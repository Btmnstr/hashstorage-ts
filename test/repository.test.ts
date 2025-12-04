import {
    isBlobDirectory,
    cleanTree,
    CommitWithHash,
    EMPTY_ROOT_HASH,
    isDirectory,
    maybeHash,
    pureBlob,
} from '../src/types';
import { HashStorage } from '../src/hashstorage';
import { makeTreeBlob } from '../src/filestorage';
import { Repository } from '../src/repository';
import { byName } from '../src/utils/path';
import { iterToArray, sortBy } from '../src/utils/array';
import { makeTree, MockOperations, data } from './helpers';
import { NotFoundError } from '../src/errors';

describe('Repository (Empty)', function () {
    let mockOps = new MockOperations();
    let storage: HashStorage = new HashStorage(mockOps);
    let repo: Repository = new Repository('', storage.objects, null);

    beforeEach(function () {
        mockOps = new MockOperations();
        storage = new HashStorage(mockOps);
        repo = new Repository('', storage.objects, null);
    });

    test('should return an empty tree as root Tree', async function () {
        expect(await repo.findTree('/')).toEqual([]);
        expect(await repo.findTree('')).toEqual([]);
    });

    test('should have a valid HEAD commit', async function () {
        expect(maybeHash(repo.headCommit.tree)).toBeTruthy();
    });

    test('should have a root dir with no contents (before commit)', async function () {
        const root = await repo.root();
        expect(await root.contents()).toEqual([]);
    });

    test('should not return any files when listing all', async function () {
        expect(await repo.listAllFiles()).toEqual([]);
    });

    test("should return a single '/' node when listing all nodes", async function () {
        expect((await repo.listAllNodes()).map(byName)).toEqual(['/']);
    });

    test('should have a known root tree hash', async function () {
        expect(await repo.rootTreeHash()).toBe(EMPTY_ROOT_HASH);
    });

    test('should return undefined looking up non-existing files', async function () {
        expect(await repo.findFile('this-file-does-not-exist')).toBe(undefined);
    });

    test('should return undefined when looking up file in non-existing dir', async function () {
        expect(await repo.findFile('non-existing-dir/no-files-here')).toBe(undefined);
    });

    test("should not be considered 'modified'", async function () {
        expect(await repo.isModified()).toBeFalsy();
    });

    test('should not have any commits', async function () {
        const log = await iterToArray(repo.log());
        expect(log).toHaveLength(0);
    });
});

describe('Repository (non-empty)', function () {
    const setupWithContent = async () => {
        const storage = new HashStorage(new MockOperations());
        const organizationId = 'uuid-org';
        const emptyRepo = new Repository(organizationId, storage.objects, null);
        await storage.objects.writeCommit(emptyRepo.headCommit);

        // Make a Tree with a bunch of different files
        const rootTree = await makeTree(storage.objects, 5);
        await emptyRepo.insertTree('/', rootTree);
        // Committing generates a new Repository that needs to be pushed to become visible
        const nonEmptyRepo = await emptyRepo.commit('email');
        await storage.pushRepository(nonEmptyRepo);
        // Return everything for use in the unit-test
        return { storage, rootTree, emptyRepo, repo: nonEmptyRepo };
    };

    test('should have a log', async function () {
        const { repo } = await setupWithContent();
        const log: CommitWithHash[] = await iterToArray(repo.log(), 2);
        expect(log.length).toBeGreaterThan(0);
    });

    test('should have a root dir', async function () {
        const storage = new HashStorage(new MockOperations());
        const emptyRepo = new Repository('uuid', storage.objects, null);
        const root = await emptyRepo.root();
        expect(isBlobDirectory(root)).toBeTruthy();
        expect(await emptyRepo.rootTreeHash()).toBe(EMPTY_ROOT_HASH);
    });

    test('should have a root dir with contents (after commit)', async function () {
        const { rootTree, repo } = await setupWithContent();
        const contents = await (await repo.root()).contents();
        expect(cleanTree(contents)).toEqual(cleanTree(rootTree.map(pureBlob)));
    });

    test('should have tree hash equal to root hash', async function () {
        const { rootTree, repo } = await setupWithContent();
        expect(repo.headCommit.tree).toEqual((await repo.root()).hash);
        const [blobFromTree, _] = makeTreeBlob('/', rootTree);
        expect((await repo.root()).hash).toEqual(blobFromTree.hash);
    });

    test('should allow adding tags', async function () {
        const { storage, repo } = await setupWithContent();
        await storage.addTag(repo.headCommit, "heut' ist mein Tag");
        const files = await storage.root.listFiles('/');
        expect(files.find((f) => f.includes('tags'))).toBeTruthy();
    });

    test('should allow setting and fetching tags', async function () {
        const { storage, repo } = await setupWithContent();
        const meinTag = "Heut'";
        await storage.addTag(repo.headCommit, meinTag);
        const tags = await storage.getTags(repo.headCommit);
        expect(tags.length).toEqual(1); // "Heut' ist ein Tag"
        expect(tags[0]).toEqual(meinTag); // "Heut' ist nicht mein Tag?"
    });

    test('should allow removing tags', async function () {
        const { storage, repo } = await setupWithContent();
        await storage.addTag(repo.headCommit, "heut'");
        await storage.addTag(repo.headCommit, 'jasmin');
        expect(await storage.getTags(repo.headCommit)).toHaveLength(2);
        await storage.removeTag(repo.headCommit, "heut'");
        expect(await storage.getTags(repo.headCommit)).toHaveLength(1);
    });

    test('should allow getting repository with tag', async function () {
        const { storage, emptyRepo, rootTree, repo } = await setupWithContent();
        // Tag the empty repo
        await storage.addTag(emptyRepo.headCommit, "heut'");

        const repoWithLatestCommit = await storage.findExistingRepository(repo.identifier);
        const repoWithTag = await storage.findExistingRepository(repo.identifier, "heut'");
        expect(repoWithLatestCommit.headCommit).not.toBe(repoWithTag.headCommit);

        const withTag = await storage.getTags(repoWithTag.headCommit);
        const oldFileCount = (await repoWithTag.listAllFiles('/')).length;
        expect(withTag[0]).toBe("heut'");
        expect(oldFileCount).toBe(0);

        const noTags = await storage.getTags(repoWithLatestCommit.headCommit);
        const newFileCount = (await repoWithLatestCommit.listAllFiles('/')).length;
        expect(noTags).toHaveLength(0);
        expect(newFileCount).toBeGreaterThan(0);
    });
});

describe('Repository list files', function () {
    const setup = async () => {
        const mockOps = new MockOperations();
        const storage = new HashStorage(mockOps);
        const rootTree = await makeTree(storage.objects, 5);
        const orgId = 'uuid-org';
        const emptyRepo = new Repository(orgId, storage.objects, null);
        await emptyRepo.insertTree('/dir/', rootTree);
        const repo = await emptyRepo.commit('email');
        await storage.pushRepository(repo);
        return { orgId, storage, rootTree, repo };
    };

    test('should allow listing all nodes', async function () {
        const { repo } = await setup();
        const allNodes = sortBy(byName, await repo.listAllNodes('/'));
        expect(allNodes.map(byName)).toEqual([
            '/',
            '/dir/',
            '/dir/file0',
            '/dir/file1',
            '/dir/file2',
            '/dir/file3',
            '/dir/file4',
        ]);
    });

    test('should allow listing all files', async function () {
        const { repo } = await setup();
        const allFiles = sortBy(byName, await repo.listAllFiles('/dir'));
        expect(allFiles.map(byName)).toEqual([
            '/dir/file0',
            '/dir/file1',
            '/dir/file2',
            '/dir/file3',
            '/dir/file4',
        ]);
    });

    test('should allow listing all nodes from subdir', async function () {
        const { repo } = await setup();
        const allNodes = sortBy(byName, await repo.listAllNodes('/dir'));
        expect(allNodes.map(byName)).toEqual([
            '/dir/',
            '/dir/file0',
            '/dir/file1',
            '/dir/file2',
            '/dir/file3',
            '/dir/file4',
        ]);
    });

    test('should allow finding a node based on path', async function () {
        const { repo } = await setup();
        const file1 = await repo.findFile('/dir/file1');
        expect(file1?.name).toBe('file1');
        const same = await repo.findFile('dir/file1');
        expect(same?.hash).toBe(file1?.hash);
    });
});

describe('Repository modify contents', function () {
    const setup = async () => {
        const mockOps = new MockOperations();
        const storage = new HashStorage(mockOps);
        const rootTree = await makeTree(storage.objects, 5);
        const orgId = 'uuid-org';
        const repo = await storage.findOrCreateRepository(orgId, 'email');
        return { mockOps, orgId, storage, rootTree, repo };
    };

    test('should report empty repos as not modified', async function () {
        const { repo } = await setup();
        expect(await repo.isModified()).toBeFalsy();
    });

    test('should be modified after adding a blob', async function () {
        const { repo, rootTree } = await setup();
        await repo.addBlobToPath('/', rootTree[0]);
        expect(await repo.isModified()).toBeTruthy();
    });

    test('should be modified after adding a blob in a subdir', async function () {
        const { repo, rootTree } = await setup();
        await repo.addBlobToPath('/dir/', rootTree[0]);
        expect(await repo.isModified()).toBeTruthy();
    });

    test('should not be modified after adding an existing blob', async function () {
        const { storage, repo, rootTree } = await setup();
        await repo.insertTree('/', rootTree);
        const fullRepo = await repo.commit('email');
        await storage.pushRepository(fullRepo);
        await fullRepo.addBlobToPath('/', rootTree[0]);
        expect(await fullRepo.isModified()).toBeFalsy();
    });

    test('should not increase the write-counts when adding a file', async function () {
        const { mockOps, repo, rootTree } = await setup();
        const prevWrites = mockOps.calls.writeBuffer;
        await repo.addBlobToPath('/', rootTree[0]);
        expect(prevWrites).toBe(mockOps.calls.writeBuffer);
    });

    test('should list modified files', async function () {
        const { repo, rootTree } = await setup();
        await repo.addBlobToPath('/', rootTree[0]);
        expect((await repo.listAllFiles('/')).map(byName)).toEqual(['/file0']);
    });

    test('should store modifications on commit', async function () {
        const { repo, rootTree } = await setup();
        await repo.addBlobToPath('/', rootTree[0]);
        const newRepo = await repo.commit('email');
        expect(async () => await repo.storage.readCommit(newRepo.headCommit.hash)).not.toThrow();
        expect(async () => await repo.storage.readTree(newRepo.headCommit.tree)).not.toThrow();
    });

    test('allow additions to create subdirectories', async function () {
        const { repo, rootTree } = await setup();
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        expect((await repo.listAllNodes('/')).map(byName)).toEqual([
            '/',
            '/dir/',
            '/dir/subdir/',
            '/dir/subdir/file0',
        ]);
    });

    test('allow additions to existing subdirectories', async function () {
        const { repo, rootTree } = await setup();
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/subdir/', rootTree[1]);
        expect((await repo.listAllFiles('/')).map(byName)).toEqual([
            '/dir/subdir/file0',
            '/dir/subdir/file1',
        ]);
    });

    test('allow additions to separate subdirectories', async function () {
        const { repo, rootTree } = await setup();
        await repo.addBlobToPath('/dir/subdir0/', rootTree[0]);
        await repo.addBlobToPath('/dir/subdir1/', rootTree[1]);
        expect((await repo.listAllFiles('/')).map(byName)).toEqual([
            '/dir/subdir0/file0',
            '/dir/subdir1/file1',
        ]);
    });

    test('should allow modifications to a new repository', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/', rootTree[1]);
        expect((await repo.listAllNodes('/')).map(byName)).toEqual([
            '/',
            '/dir/',
            '/dir/file1',
            '/dir/subdir/',
            '/dir/subdir/file0',
        ]);
    });

    test('should store modifications when committing', async function () {
        const { mockOps, storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        const prevWrites = mockOps.calls.writeBuffer ?? 0;

        const newRepo = await repo.commit('email');
        const noof_dirs = (await newRepo.listAllNodes()).filter(isDirectory).length;
        //
        expect(noof_dirs).toBe(3); // '/', 'dir/' and 'dir/subdir/'
        // Expect one write per dir, plus the commmit
        expect(prevWrites + noof_dirs + 1).toBe(mockOps.calls.writeBuffer);
        // Not pushed, HEAD is not the new commit hash
        expect(newRepo.headCommit.hash).not.toBe(repo.headCommit.hash);
    });

    test('should ignore removing non-existent file from a repository', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/', rootTree[1]);

        await repo.remove('/dir/this-file-does-not-exist');
        expect((await repo.listAllFiles('/')).map(byName)).toEqual([
            '/dir/file1',
            '/dir/subdir/file0',
        ]);
    });

    test('should allow removing a not yet comitted file from a repository', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/', rootTree[1]);

        await repo.remove('/dir/file1');
        expect((await repo.listAllFiles('/')).map(byName)).toEqual(['/dir/subdir/file0']);
    });

    test('should allow removing a comitted file from a repository', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/subdir/', rootTree[1]);
        await repo.addBlobToPath('/dir/', rootTree[2]);
        const newRepo = await repo.commit('email');

        await newRepo.remove('/dir/subdir/file1');
        expect((await newRepo.listAllFiles('/')).map(byName)).toEqual([
            '/dir/file2',
            '/dir/subdir/file0',
        ]);
    });

    test('should make sure removed files remain removed after push', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/', rootTree[2]);
        const originalRepo = await repo.commit('email');

        await originalRepo.remove('/dir/subdir/file0');
        const reducedRepo = await originalRepo.commit('email');
        await storage.pushRepository(reducedRepo);

        const latest = await storage.findExistingRepository(repo.identifier);
        expect((await latest.listAllFiles('/')).map(byName)).toEqual(['/dir/file2']);
    });

    test('should allow removing a directory from a repository', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/', rootTree[1]);
        const newRepo = await repo.commit('email');

        await newRepo.remove('/dir/subdir/');
        expect((await newRepo.listAllFiles('/')).map(byName)).toEqual(['/dir/file1']);
    });

    test('should allow renaming a file from in a directory', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);

        await repo.move('/dir/subdir/file0', '/dir/subdir/fileB');
        expect((await repo.listAllFiles('/')).map(byName)).toEqual(['/dir/subdir/fileB']);
    });

    test('should allow renaming (moving) a file from one dir to another', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);

        await repo.move('/dir/subdir/file0', '/dir/fileB');
        expect((await repo.listAllFiles('/')).map(byName)).toEqual(['/dir/fileB']);
    });

    test('should allow renaming a file from in a comitted directory', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        const newRepo = await repo.commit('email');

        await newRepo.move('/dir/subdir/file0', '/dir/subdir/fileB');
        expect((await newRepo.listAllFiles('/')).map(byName)).toEqual(['/dir/subdir/fileB']);
    });

    test('should ignore moving/renaming non-existent file', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/subdir/', rootTree[0]);
        await repo.addBlobToPath('/dir/', rootTree[1]);

        await repo.move('/dir/this-file-does-not-exist', '/dir/new-file');
        expect((await repo.listAllFiles('/')).map(byName)).toEqual([
            '/dir/file1',
            '/dir/subdir/file0',
        ]);
    });

    test('should allow renaming directories', async function () {
        const { storage, rootTree } = await setup();
        const repo = new Repository('org-id', storage.objects, null);
        await repo.addBlobToPath('/dir/', rootTree[0]);
        await repo.addBlobToPath('/dir/', rootTree[1]);

        await repo.move('/dir/', '/new-dir/');
        expect((await repo.listAllNodes('/')).map(byName)).toEqual([
            '/',
            '/new-dir/',
            '/new-dir/file0',
            '/new-dir/file1',
        ]);
    });
});

describe('Repository read files', function () {
    const setup = async () => {
        const mockOps = new MockOperations();
        const storage = new HashStorage(mockOps);
        const repo = await storage.findOrCreateRepository('org-id', 'email');
        return { mockOps, storage, repo };
    };

    test('readFile() returns Buffer for existing file', async function () {
        const { repo } = await setup();
        const content = 'hello world';
        await repo.addFile('/test.txt', data(content), 'text/plain');
        const buffer = await repo.readFile('/test.txt');
        expect(buffer.toString()).toBe(content);
    });

    test('readFile() throws NotFoundError for non-existent file', async function () {
        const { repo } = await setup();
        await expect(repo.readFile('/does-not-exist.txt')).rejects.toThrow(NotFoundError);
    });

    test('readFile() includes path and repository in error context', async function () {
        const { repo } = await setup();
        try {
            await repo.readFile('/missing.txt');
            fail('Expected NotFoundError');
        } catch (e) {
            expect(e).toBeInstanceOf(NotFoundError);
            expect((e as NotFoundError).context?.path).toBe('/missing.txt');
            expect((e as NotFoundError).context?.repository).toBe('org-id');
        }
    });

    test('readJsonFile() parses JSON and returns typed result', async function () {
        const { repo } = await setup();
        interface Config {
            name: string;
            count: number;
        }
        const config: Config = { name: 'test', count: 42 };
        await repo.addJsonFile('/config.json', config);
        const result = await repo.readJsonFile<Config>('/config.json');
        expect(result.name).toBe('test');
        expect(result.count).toBe(42);
    });

    test('readJsonFile() throws NotFoundError for non-existent file', async function () {
        const { repo } = await setup();
        await expect(repo.readJsonFile('/missing.json')).rejects.toThrow(NotFoundError);
    });
});
