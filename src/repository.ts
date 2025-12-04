import { commitIterator, makeTreeBlob, ObjectStorage } from './filestorage';
import { NotFoundError } from './errors';
import {
    Blob,
    BlobWithURL,
    isBlobFile,
    cleanBlob,
    CommitWithHash,
    composeCommit,
    computeTreeHash,
    RepoDir,
    EMPTY_COMMIT,
    EMPTY_ROOT_BLOB,
    EMPTY_ROOT_HASH,
    RepoFile,
    FSNode,
    fullPath,
    Hash,
    JSON_MIME,
    listAllNodesFlat,
    findNode,
    makeFSNode,
    MergeStrategy,
    MergeTrees,
    RepoPath,
    repoPathToString,
    toRepoPath,
    ensureRepoDir,
    ensureRepoFile,
    ensureRepoPath,
    Tree,
    TreeWithURLs,
    isDirectory,
} from './types';
import {
    byName,
    unixDirname,
    ensureDirname,
    isDirectoryWithoutParent,
    removeLeadingSlashes,
    resolvePath,
    splitFilePath,
} from './utils/path';
import { distinctBy, sortBy } from './utils/array';
import { sortJson } from './utils/json';
import { Logger, NoOpLogger } from './logger';

/**
 * The Repository object represents the commit log and
 * directory structures for all files of a repository.
 * @internal
 */
export class BaseRepository {
    protected modified: Map<string, Tree>;
    protected readonly logger: Logger;

    constructor(
        public readonly identifier: string,
        public readonly storage: ObjectStorage,
        public treeHash: Hash = EMPTY_ROOT_HASH,
        logger: Logger = new NoOpLogger()
    ) {
        this.modified = new Map<string, Tree>();
        this.logger = logger;
    }

    /**
     * This wraps the "readTree" operation, allowing it to fetch modified but yet
     *unsaved/uncommited/unpushed directories from the repository.
     */
    protected async readTree(blob: Blob): Promise<Tree> {
        try {
            const dirPath = ensureDirname(removeLeadingSlashes(blob.name));
            const modification = this.modified.get(dirPath);
            return modification === undefined
                ? await this.storage.readTree(blob.hash)
                : modification;
        } catch (e) {
            this.logger.warn('Failed to read tree, using empty', {
                dirPath: blob.name,
                hash: blob.hash,
                error: e,
            });
            return [];
        }
    }

    public async root(treeHash?: Hash): Promise<FSNode> {
        try {
            const rootBlob = { name: '/', hash: treeHash ?? this.treeHash, mime: JSON_MIME };
            return makeFSNode(this.readTree.bind(this), rootBlob);
        } catch (e) {
            this.logger.warn('Failed to read root, using empty', {
                treeHash: treeHash ?? this.treeHash,
                error: e,
            });
            return makeFSNode(this.readTree.bind(this), EMPTY_ROOT_BLOB);
        }
    }

    public async rootTreeHash(): Promise<Hash> {
        // In order to get the hash for the potentially modified root tree,
        // let ObjectStorage create a blob for it.
        return computeTreeHash(await (await this.root(this.treeHash)).contents());
    }

    public async isModified(): Promise<boolean> {
        return (await this.rootTreeHash()) !== this.treeHash;
    }

    /**
     * Find a Tree (directory, list of Blobs) by directory path
     *
     * NOTE: Always succeeds (maybe not correct?) but returns an
     * empty array if the path doesn't exist.
     */
    public async findTree(dirPath: string | RepoDir): Promise<TreeWithURLs> {
        const normalizedPath = ensureDirname(removeLeadingSlashes(ensureRepoDir(dirPath)));
        const node = await findNode(await this.root(this.treeHash), normalizedPath);
        const tree = node !== undefined ? await node.contents() : [];
        return this.storage.treeWithURLs(tree);
    }

    /**
     * Find a Blob by path (directories + filename)
     *
     * Returns the Blob if found, undefined otherwise.
     */
    public async findFile(filePath: string | RepoPath): Promise<BlobWithURL | undefined> {
        const result = await findNode(await this.root(this.treeHash), ensureRepoPath(filePath));
        return result !== undefined ? await this.storage.blobWithURL(result) : undefined;
    }

    /**
     * Read the contents of a file by path.
     *
     * Throws NotFoundError if the file doesn't exist.
     */
    public async readFile(filePath: string | RepoPath): Promise<Buffer> {
        const blob = await this.findFile(filePath);
        if (blob === undefined) {
            throw new NotFoundError(`File not found: ${filePath}`, {
                path: filePath,
                repository: this.identifier,
            });
        }
        return this.storage.readBuffer(blob.hash);
    }

    /**
     * Read and parse a JSON file.
     *
     * Throws NotFoundError if the file doesn't exist.
     */
    public async readJsonFile<T>(filePath: string | RepoPath): Promise<T> {
        const buffer = await this.readFile(filePath);
        return JSON.parse(buffer.toString('utf-8')) as T;
    }

    /**
     * Find a commit by its hash.
     */
    async findCommit(partialHash: string): Promise<CommitWithHash | undefined> {
        const fullCommitHash = await this.storage.findHash(partialHash);
        return fullCommitHash !== undefined ? this.storage.readCommit(fullCommitHash) : undefined;
    }

    /**
     * Return a flat list of all Blobs with URLs, including Blobs representing directories.
     *
     * Filenames include the full path from the 'dirPath' forward.
     * If 'recursive' is true, files and directories from all subdirectories are included.
     */
    public async listAllNodes(
        dirPath: string | RepoDir = '/',
        recursive: boolean = true
    ): Promise<TreeWithURLs> {
        // Starting from some sub-directory
        const normalizedPath = ensureDirname(resolvePath(dirPath));
        const treeNode = await findNode(await this.root(this.treeHash), normalizedPath);
        // If the node couldn't be found, return an empty array
        if (treeNode === undefined) return [];

        const blobs = recursive
            ? await listAllNodesFlat(treeNode, normalizedPath.replace(treeNode.name, ''))
            : (await treeNode.contents()).map((node) => fullPath([normalizedPath, node]));

        const blobsWithURLs = await this.storage.treeWithURLs(blobs);
        // TODO: Find out why the same node may occur twice in the listing
        return sortBy(
            byName,
            distinctBy((b) => `${b.name}#${b.hash}`, blobsWithURLs)
        );
    }

    /**
     * Return a flat list of Blobs with URLs, only including Blobs representing files.
     * (No directories.)
     *
     * Filenames include the full path from the 'dirPath' forward.
     * If 'recursive' is true, files from all subdirectories are included.
     */
    public async listAllFiles(
        dirPath: string | RepoDir = '/',
        recursive: boolean = true
    ): Promise<TreeWithURLs> {
        return (await this.listAllNodes(dirPath, recursive)).filter(isBlobFile);
    }

    /**
     * NOTE: Use full filepath, e.g. 'event-uuid/screen_0/slot_0' or 'uploads/my-fav-file.ext'
     *
     * 1. Add the file contents (data) to the object storage, resulting in a blob
     * 2. Add the blob (file-entry) to the directory specified in the file-path
     * 3. Return the resulting root blob
     */
    public async addFile(
        filePath: string | RepoFile,
        data: Buffer,
        mimeType?: string
    ): Promise<FSNode> {
        const [dirPath, fileName] = splitFilePath(ensureRepoFile(filePath));
        const newBlob = await this.storage.addFile(fileName, data, mimeType);
        return this.addBlobToPath(dirPath, newBlob);
    }

    public async addJsonFile(filePath: string | RepoFile, any: any): Promise<FSNode> {
        const data = Buffer.from(JSON.stringify(sortJson(any)));
        return this.addFile(ensureRepoFile(filePath), data, JSON_MIME);
    }

    public async remove(filePath: string | RepoPath): Promise<void> {
        const [dirPath, fileName] = splitFilePath(ensureRepoPath(filePath));
        const existingTree = await this.findTree(dirPath);
        const updatedTree = existingTree.filter((b) => b.name !== fileName);
        this.modified.set(dirPath, updatedTree);

        if (!isDirectoryWithoutParent(dirPath)) {
            // Update the parent dir if not already in the root dir
            const [newTreeBlob, _] = makeTreeBlob(dirPath, updatedTree);
            const parentDir = ensureDirname(unixDirname(dirPath));
            await this.addBlobToPath(parentDir, newTreeBlob);
        }
    }

    public async move(oldPath: string | RepoPath, newPath: string | RepoPath): Promise<void> {
        const normalizedOldPath = ensureRepoPath(oldPath);
        const normalizedNewPath = ensureRepoPath(newPath);
        const blob = await this.findFile(normalizedOldPath);
        if (blob === undefined) return;
        if (isDirectory(blob)) {
            // Recursively move contents
            const contents = await this.listAllNodes(
                ensureDirname(repoPathToString(normalizedOldPath))
            );
            for (const node of contents) {
                if (node.name === repoPathToString(normalizedOldPath)) continue;
                const subpath = node.name.replace(
                    repoPathToString(normalizedOldPath),
                    repoPathToString(normalizedNewPath)
                );
                await this.move(toRepoPath(node.name), toRepoPath(subpath));
            }
            // After moving all contents, remove original dir
            await this.remove(normalizedOldPath);
        } else {
            const [newDir, newFileName] = splitFilePath(normalizedNewPath);
            await this.remove(normalizedOldPath);
            await this.addBlobToPath(newDir, { ...blob, name: newFileName });
        }
    }

    public async insertTree(
        destination: string | RepoDir,
        tree: Tree,
        mergeTrees: MergeTrees = MergeStrategy.addOrReplaceFiles
    ): Promise<void> {
        const normalizedDestination = ensureRepoDir(destination);
        for (const blob of distinctBy(byName, tree)) {
            // Move any parts of the path from blob.name to "destination"
            await this.addBlobToPath(normalizedDestination, blob, mergeTrees);
        }
    }

    public async commitTree(
        previousCommitHash: Hash | null,
        email: string,
        message?: string,
        forceCommit?: boolean
    ): Promise<CommitWithHash | undefined> {
        const newRootHash = await this.rootTreeHash();
        if (forceCommit !== true && newRootHash === this.treeHash) {
            // Nothing to commmit
            this.logger.info('No changes to commit', { repositoryId: this.identifier });
            return undefined;
        }

        // Add the modified dirs to the object storage
        await this.addModifiedDirs();

        // Compose and write commit
        const commit = composeCommit(email, newRootHash, previousCommitHash, message);
        return this.storage.writeCommit(commit);
    }

    /* ============================================================= */

    /**
     * NOTE: Don't use this! Should be protected but it's used in unit tests.
     * Only used internally and for unittesting
     */
    async addBlobToPath(
        dirPath: RepoDir,
        newBlob: Blob,
        mergeTrees: MergeTrees = MergeStrategy.addOrReplaceFiles
    ): Promise<FSNode> {
        // Parent dir is defined by calling "dirname()" on the combined name,
        // the directory path plus the file path.
        // TODO: there should be some kind of "resolvePath" here, making sure that
        // a full path in the blob.name isn't added on top of a full dirPath

        const normalizedPath = ensureDirname(
            removeLeadingSlashes(unixDirname(ensureDirname(dirPath) + newBlob.name))
        );
        newBlob = cleanBlob(newBlob);

        const existingTree = await this.findTree(normalizedPath);
        const updatedTree = mergeTrees(existingTree, [newBlob]);

        const oldHash = computeTreeHash(existingTree);
        const newHash = computeTreeHash(updatedTree);

        if (oldHash !== newHash) {
            // Save the modification, with full path for each file
            this.modified.set(normalizedPath, updatedTree);
        }

        const [newTreeBlob, _] = makeTreeBlob(normalizedPath, updatedTree);
        if (isDirectoryWithoutParent(normalizedPath)) {
            // At the root; return the new root node
            return await makeFSNode(this.readTree.bind(this), newTreeBlob);
        }

        // Then, recursively update the parent dir
        const parentDir = ensureDirname(unixDirname(normalizedPath));
        return await this.addBlobToPath(parentDir, newTreeBlob);
    }

    /**
     * Add all modified directories (arrays of blobs) to the object storage.
     * NOTE: Internal use only!
     */
    async addModifiedDirs(): Promise<Blob | undefined> {
        const newDirBlobs = new Map<string, Blob>();
        let root: Blob | undefined = undefined;
        for (const [path, tree] of this.modified.entries()) {
            const dirBlob = await this.storage.addTree(path, tree);
            newDirBlobs.set(path, dirBlob);
            if (isDirectoryWithoutParent(path)) root = dirBlob;
        }
        return root;
    }
}

/**
 * The Repository object represents the commit log and
 * directory structures for all files of an organization.
 */
export class Repository extends BaseRepository {
    public readonly headCommit: CommitWithHash;

    constructor(
        public readonly identifier: string,
        public readonly storage: ObjectStorage,
        headCommit_: CommitWithHash | null,
        logger: Logger = new NoOpLogger()
    ) {
        super(identifier, storage, headCommit_?.tree ?? EMPTY_ROOT_HASH, logger);
        this.headCommit = headCommit_ === null ? EMPTY_COMMIT : headCommit_;
    }

    /**
     * Compose a commit for the current Repository changes,
     * potentially adding a message, and write it to this objects
     * storage
     */
    public async commit(email: string, message?: string): Promise<Repository> {
        const prevCommitHash = this.headCommit.hash;
        const commit = await this.commitTree(prevCommitHash, email, message);
        if (commit === undefined) {
            // Nothing to commmit
            return this;
        }
        // Return a new repo based from the new commit
        return new Repository(this.identifier, this.storage, commit, this.logger);
    }

    /**
     * Return an array of Commits, i.e. the log in Git terms.
     */
    public async *log(): AsyncIterable<CommitWithHash> {
        for await (const commit of commitIterator(this.storage, this.headCommit)) {
            if (commit === undefined || commit.hash === EMPTY_COMMIT.hash) break;
            yield commit;
        }
    }

    public async stepBack(): Promise<Repository | null> {
        if (this.headCommit.prev === null) return null;
        try {
            const prevCommit = await this.storage.readCommit(this.headCommit.prev);
            return new Repository(this.identifier, this.storage, prevCommit, this.logger);
        } catch (e) {
            this.logger.warn('Failed to read previous commit', {
                hash: this.headCommit.prev,
                error: e,
            });
        }
        return null;
    }
}
