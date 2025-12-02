import { Operations } from './filesystem';
import { CommitWithHash, CommitWithTags, Hash, INVALID_HASH, Tags, isUUID } from './types';
import { commitIterator, ObjectStorage, RootStorage } from './filestorage';
import { Repository } from './repository';
import { distinct } from './utils/array';
import { NoOpCache, SimpleCache } from './utils/cache';
import { Lock, LockFactory, createLock } from './utils/lock';
import { Logger, WarningsLogger } from './logger';
import { ConflictError, NotFoundError } from './errors';

const TAGS_FILENAME = '.tags';

/*
  HASH STORAGE
     *all* files by content hash, belonging too all owners
     (organizations, users, etc). Including commits, trees,
     binary files etc.

     Storage can be fs (local filesystem) or cloud.

     In the base directory, each repository head (hash of last
     commit) is stored, named according to the organization uuid.

  TEMPORARY UPLOADS ("working dir" for new files)
     one uploads dir per *organization/user* for not yet hashed/added
     files

  REPO (per organization/user)
     /uploads    [dir]    (original filenames, "inventory")
     /uuid-uuid  [dir]    (event/booth array of files)
     /uuid-uuid  [dir]    (event/booth array of files)
     /uuid-uuid  [dir]    (event/booth array of files)
     /uuid-uuid  [dir]    (event/booth array of files)

   1. user uploads a file
   2. file ends up in "uploads/user-or-organization-id"
   3. objects (the files named as hashes) are saved in "objects"
   4. each object is represented by a Blob struct
   5. each Blob is added to a Tree (think "directory")
   6. the Tree is merged with existing tree
   7. the Tree is hashed and saved as an object, returning a Blob
   8. the Blob added to the parent Tree, and so on
   9. the root Tree is saved in a Commit struct, linked to previous
  10. the Commit is saved as an object (named by its hash)
  11. the Commit hash is saved as /organization-uuid (the HEAD)

  NOTE: files per organization (one repo HEAD each)
  NOTE: all uploads are logged w email as Commits
  NOTE: all events and booths are Trees: arrays of file-Blobs
 */

// TODO: Keep track of repositorties (index/cache)

/**
 * List files in the root "folder" and filter out the ones matching the UUID
 * pattern. These are files representing repositories (repo owners)
 * and contain the corresponding repository's HEAD commit hash, which is also
 * returned.
 * @internal
 */
export async function allRepoIds(storage: HashStorage): Promise<[string, string][]> {
    const fileListing = await storage.root.listFiles('/');
    const repoIds = fileListing.filter(isUUID);
    const heads = await Promise.all(repoIds.map((repoId) => storage.root.headHash(repoId)));
    return repoIds.map((repoId, index) => [repoId, heads[index]]);
}

/**
 * HashStorage is a convenience helper class, maintaining a "root"
 * FileStorage for the plain old files (e.g. latest commit hash HEAD for
 * each organization, etc) as well as the ObjectStorage (hash-named
 * data blobs) for all the content-hashed content.
 */
export class HashStorage {
    protected readonly rootStorage: RootStorage;
    protected readonly objectStorage: ObjectStorage;
    private readonly locks = new Map<string, Lock>();
    private readonly lockFactory: LockFactory;
    private readonly logger: Logger;

    constructor(
        rootFSops: Operations,
        objectFSops?: Operations,
        lockFactory: LockFactory = createLock,
        logger: Logger = new WarningsLogger()
    ) {
        this.logger = logger;
        this.rootStorage = new RootStorage(rootFSops, '/', new NoOpCache(), logger);
        this.objectStorage = new ObjectStorage(
            objectFSops ?? rootFSops,
            'objects',
            new SimpleCache<Buffer>(),
            logger
        );
        this.lockFactory = lockFactory;
    }

    get root(): RootStorage {
        return this.rootStorage;
    }

    get objects(): ObjectStorage {
        return this.objectStorage;
    }

    private getRepositoryLock(repositoryId: string): Lock {
        let lock = this.locks.get(repositoryId);
        if (!lock) {
            lock = this.lockFactory();
            this.locks.set(repositoryId, lock);
        }
        return lock;
    }

    /** Find existing repository or fail */
    async findExistingRepository(uniqueRepoName: string, commitSpec?: string): Promise<Repository> {
        // Find the HEAD commit hash: either
        //  1. the latest
        //  2. an older commit matching 'commitSpec' using a HASH or a TAG
        //
        const headHash: Hash = await this.root.headHash(uniqueRepoName);
        if (headHash === INVALID_HASH) {
            throw new NotFoundError(`Repository not found: ${uniqueRepoName}`, {
                repositoryId: uniqueRepoName,
            });
        }
        const headCommit: CommitWithHash = await this.objects.readCommit(headHash);
        if (commitSpec !== undefined && commitSpec !== '@latest') {
            for await (const commit of commitIterator(this.objects, headCommit)) {
                if (
                    commit.hash.startsWith(commitSpec) ||
                    (await this.getTags(commit)).includes(commitSpec)
                )
                    return new Repository(uniqueRepoName, this.objects, commit, this.logger);
            }
            this.logger.warn('Commit not found', { commitSpec, repositoryId: uniqueRepoName });
        }

        // Just return a the Repository from the lastest the latest HEAD
        return new Repository(uniqueRepoName, this.objects, headCommit, this.logger);
    }

    /** Find existing or create a new repository */
    async findOrCreateRepository(uniqueRepoName: string, commitSpec?: string): Promise<Repository> {
        try {
            return await this.findExistingRepository(uniqueRepoName, commitSpec);
        } catch (e) {
            // Create a brand new empty repository (previous commit is null)
            this.logger.debug('Repository not found, creating new', {
                repositoryId: uniqueRepoName,
            });
            return new Repository(uniqueRepoName, this.objects, null, this.logger);
        }
    }

    async pushCommit(repositoryId: string, commit: CommitWithHash): Promise<CommitWithHash> {
        const lock = this.getRepositoryLock(repositoryId);
        await lock.acquire();
        // Read the current HEAD hash (commit hash) if any
        const headHash: Hash = await this.root.headHash(repositoryId);
        if (headHash === INVALID_HASH) {
            // No existing HEAD - this is a new repository
            this.logger.debug('No existing HEAD', { repositoryId });
        }
        // Only update if changed
        if (commit.hash !== headHash) {
            // Update only of previous hash is either INVALID_HASH or "prev"
            if (headHash === INVALID_HASH || headHash === commit.prev) {
                try {
                    const newHeadHash = await this.objects.writeCommit(commit);
                    await this.root.writeHead(repositoryId, newHeadHash.hash);
                } catch (e) {
                    this.logger.error('Failed to update HEAD', { repositoryId, error: e });
                }
            } else {
                lock.release();
                throw new ConflictError('Cannot push commit: HEAD has diverged', {
                    repositoryId,
                    currentHead: headHash,
                    commitPrev: commit.prev,
                });
            }
        }
        lock.release();
        return commit;
    }

    async pushRepository(repository: Repository): Promise<CommitWithHash> {
        return this.pushCommit(repository.identifier, repository.headCommit);
    }

    public async readTags(): Promise<Tags> {
        try {
            const tagsBuffer = await this.root.readFile(TAGS_FILENAME);
            return JSON.parse(tagsBuffer.toString('utf8'));
        } catch (e) {
            // Tags file doesn't exist yet - using empty tags
            this.logger.debug('Tags file not found, using empty tags');
        }
        return {} as Tags;
    }

    public async writeTags(tags: Tags): Promise<Tags> {
        await this.root.writeJsonFile(TAGS_FILENAME, tags);
        return tags;
    }

    public async addTag(commit: CommitWithHash, tag: string): Promise<CommitWithHash> {
        const tags = await this.readTags();
        tags[commit.hash] = distinct([...(tags[commit.hash] ?? []), tag]);
        await this.writeTags(tags);
        return commit;
    }

    public async removeTag(commit: CommitWithHash, removeThisTag: string): Promise<CommitWithHash> {
        const tags = await this.readTags();
        if (commit.hash in tags)
            tags[commit.hash] = tags[commit.hash].filter((tag) => tag !== removeThisTag);
        await this.writeTags(tags);
        return commit;
    }

    public async getTags(commit: CommitWithHash): Promise<string[]> {
        const tags = await this.readTags();
        return commit.hash in tags ? tags[commit.hash] : [];
    }

    async findHash(partialHash: string): Promise<Hash | undefined> {
        return this.objects.findHash(partialHash);
    }

    async findCommit(partialHash: string): Promise<CommitWithHash | undefined> {
        const fullCommitHash = await this.findHash(partialHash);
        return fullCommitHash !== undefined ? this.objects.readCommit(fullCommitHash) : undefined;
    }

    async containsHash(partialHash: string): Promise<boolean> {
        return (await this.findHash(partialHash)) !== undefined;
    }

    /**
     * Add tags to log (array of Commits)
     */
    public async addTags(commits: CommitWithHash[]): Promise<CommitWithTags[]> {
        const tags = await this.readTags();
        return commits.map((commit) => ({ ...commit, tags: tags[commit.hash] ?? [] }));
    }
}
