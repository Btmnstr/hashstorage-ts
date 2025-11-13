import * as path from "path";
import {
    Blob,
    BlobWithURL,
    cleanTree,
    Commit,
    CommitWithHash,
    computeHash,
    filePathForHash,
    hashPath,
    hashFromFilePath,
    isNotHash,
    JSON_MIME,
    makeBlob,
    maybeHash,
    pureCommit,
    Tree,
    TreeWithURLs,
    EMPTY_ROOT_HASH,
} from "./types";
import { Operations } from "./filesystem";
import {
    basename,
    dirname,
    distinct,
    ensureDirname,
    isEmptyObject,
    removeLeadingSlashes,
} from "./utils/path";
import { CacheContainer } from "node-ts-cache";
import { MemoryStorage } from "node-ts-cache-storage-memory";
import * as mime from "mime-types";

const TTL = { ttl: 60 * 60 * 3 };

/**
 * The default Mime-type is computed based on the filename extension.
 * Not optimal since it's not unique.
 */
export function defaultMimeTypeFor(fileName: string): string {
    const mimeFromExtension: string | false = mime.lookup(basename(fileName));
    return typeof mimeFromExtension === "string" ? mimeFromExtension : "application/octet-stream";
}

class NoCache {
    getItem: (path: string) => Promise<Buffer | undefined> = _path => Promise.resolve(undefined);
    setItem: (path: string, data: Buffer, options: any) => Promise<void> = (_path, _data, _options) =>
        Promise.resolve(undefined);
}

const MAX_CACHED_FILE_SIZE: number = 1024 * 512; // 0.5 Mb

export function makeFileBlob(filename: string, data: Buffer, mimeType: string): [Blob, Buffer] {
    const blobName = basename(filename);
    return [makeBlob(computeHash(data), blobName, mimeType.trim()), data];
}

export function makeTreeBlob(dirpath: string, tree: Tree): [Blob, Buffer] {
    // Return a Blob with all data (name, hash, mime)
    const data = Buffer.from(JSON.stringify(cleanTree(tree)), "utf-8");
    const blobName = ensureDirname(basename(dirpath));
    return [makeBlob(computeHash(data), blobName, JSON_MIME), data];
}

/**
 * The FileStorage object represents the backing storage for the hash storage manager.
 * There are two distinct implementations:
 *
 *  1. root file storage keeping track of repository heads, and
 *  2. objects storage, where data is saved named by their resp. hash
 *
 * NOTE: This is the base class; do not instantiate FileStorage.
 */
class FileStorage {
    /**
     * NOTE: the 'Operations' define the real root dir (think "chroot")
     */
    public constructor(
        private _op: Operations,
        protected _storageRootDir: string = "/",
        protected cache = new NoCache()
    ) {}

    get baseDir(): string {
        return this._storageRootDir;
    }

    public async listFiles(dirPath: string, recursive: boolean = true): Promise<string[]> {
        const files = await this._op.listFiles(path.join(this._storageRootDir, dirPath));
        // Remove leading ./ or / and return only unique matches
        const cleanedUpFiles = files.map(removeLeadingSlashes);
        const keepLevels = dirPath.split("/").length + 1;
        return distinct(
            (recursive
                ? cleanedUpFiles
                : cleanedUpFiles.map(file => path.join(...file.split("/").slice(0, keepLevels)))
            ).sort()
        );
    }

    /**
     * Read file contents, return Buffer
     */
    public async readFile(
        filePath: string,
        position?: number | undefined,
        length?: number | undefined
    ): Promise<Buffer> {
        const localPath = path.join(this._storageRootDir, filePath);
        if (position !== undefined && length !== undefined) {
            // Partial content; don't use cache
            return this._op.readBuffer(localPath, position, length);
        }
        let data: Buffer | undefined = await this.cache.getItem(filePath);
        if (data === undefined) {
            data = await this._op.readBuffer(localPath, position, length);
            if (Buffer.byteLength(data) < MAX_CACHED_FILE_SIZE)
                this.cache.setItem(filePath, data, TTL);
        }
        return data;
    }

    /**
     * Write file, ensure directory exists
     */
    public async writeFile(filePath: string, data: Buffer, mimeType: string): Promise<void> {
        const fullFilePath = path.join(this._storageRootDir, filePath);
        if (Buffer.byteLength(data) < MAX_CACHED_FILE_SIZE) this.cache.setItem(filePath, data, TTL);
        await this._op.mkdir(path.dirname(fullFilePath));
        return this._op.writeBuffer(fullFilePath, data, mimeType);
    }

    /**
     * Get the access URL for the specified file.
     *
     * This will return an URL whether the file exists or not.
     */
    public async fileURL(filePath: string): Promise<string> {
        return this._op.composeAccessURL(path.join(this._storageRootDir, filePath));
    }
}

/**
 * Represents the files used to keep track of repositories; the hash
 * storage manager root storage, if you will.
 */
export class RootStorage extends FileStorage {
    public constructor(ops: Operations, storageDir: string = "/") {
        super(ops, storageDir);
    }

    /**
     * Read the HEAD *hash* (latest commit hash)
     *
     * NOTE: this hash is not stored in an ObjectStorage. Repository HEAD
     * hashes are stored in the root storage.
     */
    public async headHash(organizationId: string): Promise<string> {
        const contents = await this.readFile(organizationId);
        return contents.toString("utf8");
    }

    /**
     * Write the HEAD (latest commit hash)
     *
     * Path/filename for this HEAD is /organization-uuid,
     * contents is the the commit hash, as a simple string
     */
    public async writeHead(organizationId: string, commitHash: string): Promise<string> {
        await this.writeFile(organizationId, Buffer.from(commitHash), "text/plain");
        return commitHash;
    }

    /**
     * Convenience function; write JSON
     */
    public async writeJsonFile(filePath: string, plainJSObject: any): Promise<void> {
        const data = Buffer.from(JSON.stringify(plainJSObject), "utf8");
        return this.writeFile(filePath, data, JSON_MIME);
    }
}

/**
 * ObjectStorage is a FileStorage (of course) specialized for storing
 * *objects* i.e. files named according to the hash of their contents.
 */
export class ObjectStorage extends FileStorage {
    protected knownHashes = new Set<string>();

    /**
     * ObjectStorage represents the backing storage for all object
     * files (i.e. named by their hashes).
     */
    public constructor(ops: Operations, storageRootDir: string = "objects") {
        super(ops, storageRootDir, new CacheContainer(new MemoryStorage()));
    }

    /**
     * Search for the FIRST full hash matching an abbreviated hash string
     */
    public async findHash(partialHash: string): Promise<string | undefined> {
        if (isNotHash(partialHash)) return undefined;

        const existing = this.knownHashes.has(partialHash)
            ? partialHash
            : [...this.knownHashes.values()].find(hash => hash.startsWith(partialHash));
        if (existing) return existing;

        const files = await this.listFiles(dirname(filePathForHash(partialHash)));
        const hashes = files.map(hashFromFilePath).filter(maybeHash);

        let found: string | undefined = undefined;
        for (const hash of hashes) {
            this.knownHashes.add(hash);
            found = found ?? (hash.startsWith(partialHash) ? hash : undefined);
        }
        return found;
    }

    /**
     * Given a hash, read the file contents as a Buffer
     * (e.g. anything non-text)
     */
    public async readBuffer(
        hash: string,
        position?: number | undefined,
        length?: number | undefined
    ): Promise<Buffer> {
        // Always succeed reading the empty root hash (no need for a backing file)
        if (hash === EMPTY_ROOT_HASH) return Buffer.from("[]");

        const contents = await this.readFile(filePathForHash(hash), position, length);
        this.knownHashes.add(hash);
        return contents;
    }

    /**
     * Given a hash, read the file contents as a utf-8 string
     * (e.g. for all the json-objects like Trees and Commits)
     */
    async readObject(hash: string): Promise<string> {
        const contents = await this.readBuffer(hash);
        return contents.toString("utf8");
    }

    /**
     * Save the file contents (data, Buffer) in the objects destination dir,
     * naming the file according to the hash of the content.
     */
    async writeObject(data: Buffer, mimeType: string): Promise<string> {
        const hash = computeHash(data);
        if (!this.knownHashes.has(hash)) {
            // Not known to exist, write it and remember it:
            await this.writeFile(filePathForHash(hash), data, mimeType);
            this.knownHashes.add(hash);
        }
        return hash;
    }

    // =====================================================================
    // The following methods are convenience/helper methods
    //

    /**
     * Read a Tree from a json-file --- the tree is an array of
     * Blobs, i.e. the directory contents of a repository directory
     */
    public async readTree(treeHash: string): Promise<Tree> {
        const treeAsString = await this.readObject(treeHash);
        let tree = JSON.parse(treeAsString) as Tree;
        tree = tree === undefined || isEmptyObject(tree) ? [] : tree;
        for (let hash of [treeHash, ...tree.map(a => a.hash)]) this.knownHashes.add(hash);
        return tree;
    }

    /**
     * For convenience, the returned commit is augmented with the
     * commit hash; this is useful for the log() command and such
     */
    public async readCommit(commitHash: string): Promise<CommitWithHash> {
        const commitAsString = await this.readObject(commitHash);
        const commit = JSON.parse(commitAsString);
        this.knownHashes.add(commitHash);
        return { ...commit, hash: commitHash };
    }

    /**
     * Write a Commit object as a json object file and return its
     * hash.
     */
    public async writeCommit(commit: Commit): Promise<CommitWithHash> {
        const data = Buffer.from(JSON.stringify(pureCommit(commit)));
        const hash = await this.writeObject(data, JSON_MIME);
        return { ...commit, hash };
    }

    public async writeBlob(blob: Blob, data: Buffer): Promise<Blob> {
        // NOTE: this does't actually save the 'blob', it saves the 'data' but
        // uses metadata from the blob. The blob should be saved as part
        // of a Tree (directory, list of Blobs)
        const hash = await this.writeObject(data, blob.mime);
        if (blob.hash !== hash) throw new Error(`Encoding error: {blob.name}`);
        return blob;
    }

    /**
     * Add a file (binary data), return a Blob.
     *
     * NOTE: This has nothing to do with directories: just add the data named after the
     * hash and return a Blob containing the information. If the blob is not saved, the
     * file contents will be lost (albeit still safely stored).
     */
    public async addFile(filename: string, buffer: Buffer, mimeType?: string): Promise<Blob> {
        const mime: string = mimeType ?? defaultMimeTypeFor(filename);
        const [blob, data] = makeFileBlob(basename(filename), buffer, mime);
        return this.writeBlob(blob, data);
    }

    /**
     * Add a Tree, return its Blob
     * NOTE: This assumes all files are already added!
     */
    public async addTree(dirPath: string, tree: Tree): Promise<Blob> {
        const [blob, data] = makeTreeBlob(ensureDirname(basename(dirPath)), tree);
        return this.writeBlob(blob, data);
    }

    // MISC

    /**
     * Return the url (string) for the file/object identified by 'hash'
     */
    public async hashURL(hash: string): Promise<string> {
        const { dir, filename } = hashPath(hash);
        return this.fileURL(path.join(dir, filename));
    }

    /**
     * Return the URL (string) for the file/object defined by 'blob' constructed by its hash
     */
    public async objectURL(blob: Blob): Promise<string> {
        return this.hashURL(blob.hash);
    }

    public async blobWithURL(blob: Blob): Promise<BlobWithURL> {
        return { ...blob, url: await this.objectURL(blob) };
    }

    public async treeWithURLs(tree: Tree): Promise<TreeWithURLs> {
        return Promise.all(tree.map(this.blobWithURL.bind(this)));
    }
}

/**
 * Helper function, an async generator for reading the commit log entry by entry
 */
export async function* commitIterator(storage: ObjectStorage, startCommit: CommitWithHash) {
    let commit: CommitWithHash = startCommit;
    do {
        yield Promise.resolve(commit);
        try {
            commit = await storage.readCommit(commit.prev);
        } catch (e) {
            // console.log("ERR:", commit.prev, e);
            break;
        }
    } while (true);
}
