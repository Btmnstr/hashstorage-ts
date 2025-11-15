import * as path from 'path';
import {
    Blob,
    BlobWithURL,
    cleanTree,
    Commit,
    CommitWithHash,
    computeHash,
    RepoDir,
    filePathForHash,
    Hash,
    hashPath,
    hashFromFilePath,
    INVALID_HASH,
    isNotHash,
    JSON_MIME,
    makeBlob,
    maybeHash,
    pureCommit,
    toHash,
    unsafeToHash,
    Tree,
    TreeWithURLs,
    EMPTY_ROOT_HASH,
} from './types';
import { Operations } from './filesystem';
import {
    unixBasename,
    unixDirname,
    ensureDirname,
    isEmptyObject,
    removeLeadingSlashes,
} from './utils/path';
import { distinct } from './utils/array';
import { SimpleCache, NoCache } from './utils/cache';
import { mimeTypeFor } from './utils/mime';
import { Logger, NoOpLogger } from './logger';
import { ValidationError } from './errors';

/**
 * The default Mime-type is computed based on the filename extension.
 * Not optimal since it's not unique.
 * @internal
 */
export function defaultMimeTypeFor(fileName: string): string {
    return mimeTypeFor(unixBasename(fileName));
}

const MAX_CACHED_FILE_SIZE: number = 1024 * 512; // 0.5 Mb

/**
 * Create a file blob with computed hash
 * @internal
 */
export function makeFileBlob(filename: string, data: Buffer, mimeType: string): [Blob, Buffer] {
    const blobName = unixBasename(filename);
    return [makeBlob(computeHash(data), blobName, mimeType.trim()), data];
}

/**
 * Create a tree blob (directory) with computed hash
 * @internal
 */
export function makeTreeBlob(dirpath: RepoDir, tree: Tree): [Blob, Buffer] {
    // Return a Blob with all data (name, hash, mime)
    const data = Buffer.from(JSON.stringify(cleanTree(tree)), 'utf-8');
    const blobName = ensureDirname(unixBasename(dirpath));
    return [makeBlob(computeHash(data), blobName, JSON_MIME), data];
}

/**
 * The FileStorage object represents the backing storage for the hash storage manager.
 * There are two distinct implementations:
 *
 *  1. root file storage keeping track of repository heads, and
 *  2. objects storage, where data is saved named by their resp. hash
 *
 * NOTE: This is the base class; DO NOT INSTANTIATE FILESTORAGE.
 * @internal
 */
export class FileStorage {
    protected readonly logger: Logger;

    /**
     * NOTE: the 'Operations' define the real root dir (think "chroot")
     */
    public constructor(
        private readonly _op: Operations,
        protected readonly _storageRootDir: string = '/',
        protected cache: NoCache<Buffer> | SimpleCache<Buffer> = new NoCache(),
        logger: Logger = new NoOpLogger()
    ) {
        this.logger = logger;
    }

    get baseDir(): string {
        return this._storageRootDir;
    }

    public async listFiles(dirPath: string, recursive: boolean = true): Promise<string[]> {
        const files = await this._op.listFiles(path.join(this._storageRootDir, dirPath));
        // Remove leading ./ or / and return only unique matches
        const cleanedUpFiles = files.map(removeLeadingSlashes);
        const keepLevels = dirPath.split('/').length + 1;
        return distinct(
            (recursive
                ? cleanedUpFiles
                : cleanedUpFiles.map((file) => path.join(...file.split('/').slice(0, keepLevels)))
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
                await this.cache.setItem(filePath, data);
        }
        return data;
    }

    /**
     * Write file, ensure directory exists
     */
    public async writeFile(filePath: string, data: Buffer, mimeType: string): Promise<void> {
        const fullFilePath = path.join(this._storageRootDir, filePath);
        if (Buffer.byteLength(data) < MAX_CACHED_FILE_SIZE)
            await this.cache.setItem(filePath, data);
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
    public constructor(
        ops: Operations,
        storageDir: string = '/',
        logger: Logger = new NoOpLogger()
    ) {
        super(ops, storageDir, new NoCache(), logger);
    }

    /**
     * Read the HEAD *hash* (latest commit hash)
     *
     * Returns INVALID_HASH if the repository does not exist (e.g., new empty repository).
     *
     * NOTE: this hash is not stored in an ObjectStorage. Repository HEAD
     * hashes are stored in the root storage.
     */
    public async headHash(repositoryId: string): Promise<Hash> {
        try {
            const contents = await this.readFile(repositoryId);
            return toHash(contents.toString('utf8'));
        } catch (e) {
            return INVALID_HASH;
        }
    }

    /**
     * Write the HEAD (latest commit hash)
     *
     * Path/filename for this HEAD is /repository-id,
     * contents is the the commit hash, as a simple string
     */
    public async writeHead(repositoryId: string, commitHash: Hash): Promise<Hash> {
        await this.writeFile(repositoryId, Buffer.from(commitHash), 'text/plain');
        return commitHash;
    }

    /**
     * Convenience function; write JSON
     */
    public async writeJsonFile(filePath: string, plainJSObject: any): Promise<void> {
        const data = Buffer.from(JSON.stringify(plainJSObject), 'utf8');
        return this.writeFile(filePath, data, JSON_MIME);
    }
}

/**
 * ObjectStorage is a FileStorage (of course) specialized for storing
 * *objects* i.e. files named according to the hash of their contents.
 */
export class ObjectStorage extends FileStorage {
    protected readonly knownHashes = new Set<Hash>();

    /**
     * ObjectStorage represents the backing storage for all object
     * files (i.e. named by their hashes).
     */
    public constructor(
        ops: Operations,
        storageRootDir: string = 'objects',
        logger: Logger = new NoOpLogger()
    ) {
        super(ops, storageRootDir, new SimpleCache<Buffer>(), logger);
    }

    /**
     * Search for the FIRST full hash matching an abbreviated hash string
     */
    public async findHash(partialHash: string): Promise<Hash | undefined> {
        if (isNotHash(partialHash)) return undefined;

        const partialAsHash = unsafeToHash(partialHash);
        const existing = this.knownHashes.has(partialAsHash)
            ? partialAsHash
            : [...this.knownHashes.values()].find((hash) => hash.startsWith(partialHash));
        if (existing) return existing;

        const files = await this.listFiles(unixDirname(filePathForHash(partialAsHash)));
        const hashes = files.map(hashFromFilePath).filter(maybeHash);

        let found: Hash | undefined = undefined;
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
        hash: Hash,
        position?: number | undefined,
        length?: number | undefined
    ): Promise<Buffer> {
        // Always succeed reading the empty root hash (no need for a backing file)
        if (hash === EMPTY_ROOT_HASH) return Buffer.from('[]');

        const contents = await this.readFile(filePathForHash(hash), position, length);
        this.knownHashes.add(hash);
        return contents;
    }

    /**
     * Given a hash, read the file contents as a utf-8 string
     * (e.g. for all the json-objects like Trees and Commits)
     */
    async readObject(hash: Hash): Promise<string> {
        const contents = await this.readBuffer(hash);
        return contents.toString('utf8');
    }

    /**
     * Save the file contents (data, Buffer) in the objects destination dir,
     * naming the file according to the hash of the content.
     */
    async writeObject(data: Buffer, mimeType: string): Promise<Hash> {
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
    public async readTree(treeHash: Hash): Promise<Tree> {
        const treeAsString = await this.readObject(treeHash);
        let tree = JSON.parse(treeAsString) as Tree;
        // Handle edge cases: undefined (invalid JSON) or empty object {} (should be [])
        tree = tree === undefined || isEmptyObject(tree) ? [] : tree;
        for (let hash of [treeHash, ...tree.map((a) => a.hash)]) this.knownHashes.add(hash);
        return tree;
    }

    /**
     * For convenience, the returned commit is augmented with the
     * commit hash; this is useful for the log() command and such
     */
    public async readCommit(commitHash: Hash): Promise<CommitWithHash> {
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
        if (blob.hash !== hash) {
            throw new ValidationError(
                `Hash mismatch for ${blob.name}: expected ${blob.hash}, got ${hash}`,
                { blobName: blob.name, expectedHash: blob.hash, actualHash: hash }
            );
        }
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
        const [blob, data] = makeFileBlob(unixBasename(filename), buffer, mime);
        return this.writeBlob(blob, data);
    }

    /**
     * Add a Tree, return its Blob
     * NOTE: This assumes all files are already added!
     */
    public async addTree(dirPath: string, tree: Tree): Promise<Blob> {
        const [blob, data] = makeTreeBlob(ensureDirname(unixBasename(dirPath)), tree);
        return this.writeBlob(blob, data);
    }

    // MISC

    /**
     * Return the url (string) for the file/object identified by 'hash'
     */
    public async hashURL(hash: Hash): Promise<string> {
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
 * @internal
 */
export async function* commitIterator(storage: ObjectStorage, startCommit: CommitWithHash) {
    let commit: CommitWithHash = startCommit;
    do {
        yield Promise.resolve(commit);
        try {
            commit = await storage.readCommit(commit.prev);
        } catch (e) {
            // End of commit chain
            break;
        }
    } while (true);
}
