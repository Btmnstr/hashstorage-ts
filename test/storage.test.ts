import {
    Blob,
    blobMapByHash,
    blobMapByName,
    composeCommit,
    computeHash,
    computeTreeHash,
    EMPTY_ROOT_HASH,
    filePathForHash,
    isNotHash,
    MergeStrategy,
    toRepoFile,
    toRepoDir,
    toRepoPath,
    repoPathToString,
    ensureRepoDir,
} from '../src/types';
import { ObjectStorage, RootStorage } from '../src/filestorage';
import { HashStorage } from '../src/hashstorage';
import { Repository } from '../src/repository';
import {
    unixBasename,
    unixDirname,
    ensureDirname,
    firstDir,
    isDirectoryName,
    isFileName,
    splitFilePath,
} from '../src/utils/path';
import { distinct, first } from '../src/utils/array';
import { data, makeTree, MockOperations, NOOPS } from './helpers';

// Insert the a new Blob into a directory and commit it
async function addFileToDir(
    storage: HashStorage,
    repo: Repository,
    filePath: string
): Promise<Repository> {
    await repo.addFile(toRepoFile(filePath), data(filePath), 'application/json');
    const newRepo = await repo.commit('email');
    storage.pushRepository(newRepo);
    return newRepo;
}

describe('Repository Path Types', function () {
    test('should create RepoFile from strings without trailing slash', function () {
        const filePath1 = toRepoFile('/dir/file.txt');
        const filePath2 = toRepoFile('dir/subdir/file');
        expect(repoPathToString(filePath1)).toBe('/dir/file.txt');
        expect(repoPathToString(filePath2)).toBe('dir/subdir/file');
        expect(isFileName(repoPathToString(filePath1))).toBe(true);
        expect(isDirectoryName(repoPathToString(filePath1))).toBe(false);
    });

    test('should create RepoDir from strings with trailing slash (strict)', function () {
        const dirPath1 = toRepoDir('/dir/subdir/');
        const rootPath = toRepoDir('/');
        expect(repoPathToString(dirPath1)).toBe('/dir/subdir/');
        expect(repoPathToString(rootPath)).toBe('/');
        expect(isDirectoryName(repoPathToString(dirPath1))).toBe(true);
        expect(isFileName(repoPathToString(dirPath1))).toBe(false);
    });

    test('should throw error when creating RepoDir without trailing slash', function () {
        expect(() => toRepoDir('dir/subdir')).toThrow("RepoDir must end with '/'");
        expect(() => toRepoDir('/dir')).toThrow("RepoDir must end with '/'");
    });

    test('should use ensureRepoDir to normalize paths without trailing slash', function () {
        const dirPath = ensureRepoDir('/dir/subdir');
        expect(repoPathToString(dirPath)).toBe('/dir/subdir/');
        expect(isDirectoryName(repoPathToString(dirPath))).toBe(true);
    });

    test('should automatically detect path type with toRepoPath', function () {
        const filePath = toRepoPath('/dir/file.txt');
        const dirPath = toRepoPath('/dir/subdir/');
        expect(isFileName(repoPathToString(filePath))).toBe(true);
        expect(isDirectoryName(repoPathToString(dirPath))).toBe(true);
    });

    test('should throw error when creating RepoFile with trailing slash', function () {
        expect(() => toRepoFile('/dir/file/')).toThrow("RepoFile cannot end with '/'");
    });

    test('should throw error when creating RepoFile for root', function () {
        expect(() => toRepoFile('/')).toThrow('RepoFile cannot be root');
        expect(() => toRepoFile('')).toThrow('RepoFile cannot be root');
    });

    test('should handle root directory correctly', function () {
        const rootPath = toRepoDir('/');
        expect(repoPathToString(rootPath)).toBe('/');
        expect(isDirectoryName(repoPathToString(rootPath))).toBe(true);
    });

    test('should work with ensureDirname to create RepoDir', function () {
        const dirPath1 = ensureDirname('/dir/subdir');
        const dirPath2 = ensureDirname('/dir/subdir/');
        expect(repoPathToString(dirPath1)).toBe('/dir/subdir/');
        expect(repoPathToString(dirPath2)).toBe('/dir/subdir/');
        expect(isDirectoryName(repoPathToString(dirPath1))).toBe(true);
    });

    test('should work with splitFilePath returning RepoDir', function () {
        const [dirPath, fileName] = splitFilePath('/dir/subdir/file.txt');
        expect(repoPathToString(dirPath)).toBe('dir/subdir/');
        expect(fileName).toBe('file.txt');
        expect(isDirectoryName(repoPathToString(dirPath))).toBe(true);
    });
});

describe('Asset Storage helpers', function () {
    test('should be able to discriminate non-hash-like strings', function () {
        expect(isNotHash('filename.jpg')).toBe(true);
        expect(isNotHash('Fecabeba01')).toBe(false);
        expect(isNotHash('köttbulle')).toBe(true);
        expect(isNotHash(computeHash(data('köttbulle')))).toBe(false);
    });

    test('should be able to calculate hashes for trees', function () {
        const hash1 = computeTreeHash([
            {
                hash: 'd0885ad53165cf4323924f1f27af609c756be892',
                name: 'cb26422d-5f33-42b6-805e-747ce48b6339/',
                mime: 'application/json',
                contents: ['stuff'],
            },
        ]);
        const hash2 = computeTreeHash([
            {
                mime: 'application/json',
                hash: 'd0885ad53165cf4323924f1f27af609c756be892',
                name: 'cb26422d-5f33-42b6-805e-747ce48b6339/',
            },
        ]);
        const json =
            '[{"hash":"d0885ad53165cf4323924f1f27af609c756be892","name":"cb26422d-5f33-42b6-805e-747ce48b6339/","mime":"application/json"}]';
        const hash3 = computeHash(Buffer.from(json));
        expect(hash1).toBe(hash2);
        expect(hash2).toBe(hash3);
    });

    test('should be able tell file names from directory names', function () {
        expect(isDirectoryName('filename.jpg')).toBe(false);
        expect(isDirectoryName('Fecabeba')).toBe(false);
        expect(isDirectoryName('direcrtory/')).toBe(true);
        expect(isDirectoryName('dir/dir/dir/')).toBe(true);
    });

    test('should handle unixDirname()', function () {
        expect(unixDirname('/this/path/')).toBe('/this');
        expect(unixDirname('this/path/')).toBe('this');
        expect(unixDirname('/this/file')).toBe('/this');
        expect(unixDirname('/this/')).toBe('/');
        expect(unixDirname('this/')).toBe('');
        expect(unixDirname('this')).toBe('');
        expect(unixDirname('/')).toBe('/');
        expect(unixDirname('')).toBe('');
    });

    test('should handle firstDir()', function () {
        expect(firstDir('/this/path/of/many/')).toBe('this/');
        expect(firstDir('this/path/of/many/')).toBe('this/');
        expect(firstDir('/this')).toBe('/');
        expect(firstDir('/this/')).toBe('this/');
        expect(firstDir('this')).toBe('/');
        expect(firstDir('/')).toBe('/');
        expect(firstDir('')).toBe('/');
    });

    test('should handle unixBasename()', function () {
        expect(unixBasename('/this/path/')).toBe('path');
        expect(unixBasename('/this/file')).toBe('file');
        expect(unixBasename('/this')).toBe('this');
        expect(unixBasename('/this/')).toBe('this');
        expect(unixBasename('this/')).toBe('this');
        expect(unixBasename('this\\')).toBe('this');
        expect(unixBasename('this')).toBe('this');
        expect(unixBasename('/')).toBe('/');
        expect(unixBasename('')).toBe('');
    });

    test('should allow splitting filename from dirs', function () {
        expect(splitFilePath('/this/subdir/path/file')).toEqual(['this/subdir/path/', 'file']);
        expect(splitFilePath('/this/path/')).toEqual(['this/', 'path/']);
        expect(splitFilePath('/this/file')).toEqual(['this/', 'file']);
        expect(splitFilePath('/this')).toEqual(['/', 'this']);
        expect(splitFilePath('/this/')).toEqual(['/', 'this/']);
        expect(splitFilePath('this/')).toEqual(['/', 'this/']);
        expect(splitFilePath('this')).toEqual(['/', 'this']);
        expect(splitFilePath('/')).toEqual(['/', '']);
        expect(splitFilePath('')).toEqual(['/', '']);
    });

    test('should handle ensureDirname()', function () {
        expect(ensureDirname('/this/path/')).toBe('/this/path/');
        expect(ensureDirname('/this/file')).toBe('/this/file/');
        expect(ensureDirname('file')).toBe('file/');
        expect(ensureDirname('/')).toBe('/');
        expect(ensureDirname('')).toBe('/');
    });

    test('should add hashes to the Blobs of added files', function (done) {
        makeTree(new ObjectStorage(NOOPS), 3).then((tree) => {
            expect('hash' in tree[0]).toBe(true);
            expect(tree[0].hash.length).toBeGreaterThanOrEqual(20);
            expect(tree[0].hash).not.toBe(tree[1].hash);
            done();
        });
    });

    test('should arrange blobs of a tree as dict by hash', function (done) {
        makeTree(new ObjectStorage(NOOPS), 3).then((tree) => {
            const groupedByHash = blobMapByHash(tree);
            const allHashes = tree.map((blob) => blob.hash);

            expect([...groupedByHash.keys()]).toEqual(allHashes);
            expect([...groupedByHash.values()].map(first)).toEqual(tree);
            done();
        });
    });

    test('should arrange blobs of a tree as dict by name', function (done) {
        makeTree(new ObjectStorage(NOOPS), 3).then((tree) => {
            const treeAsDictByName = blobMapByName(tree);
            const allNames = tree.map((blob) => blob.name);

            expect([...treeAsDictByName.keys()]).toEqual(allNames);
            expect([...treeAsDictByName.values()]).toEqual(tree);
            done();
        });
    });

    test('should revert a dict of blobs into a tree', function (done) {
        makeTree(new ObjectStorage(NOOPS), 3).then((tree) => {
            const treeAsDictByName = blobMapByName(tree);
            const restoredTree = [...treeAsDictByName.values()];
            expect(tree).toEqual(restoredTree);
            done();
        });
    });
});

describe('Merge strategies', function () {
    async function setup() {
        const storage = new ObjectStorage(NOOPS);
        const existing = await makeTree(storage, 3);
        const newFile = (name: string, content: string) =>
            storage.addFile(name, data(content), 'text/plain');
        const file1 = await newFile('new-file-1', '1');
        const file2 = await newFile('new-file-2', '2');
        // const file1_new_name = await newFile("new-file-1-other-name", "1");
        const new_data_old_name = await newFile(existing[0].name, '1');
        return { storage, existing, file1, file2, new_data_old_name };
    }

    test('should allow adding files', async () => {
        const { existing, file1, file2 } = await setup();
        const newTree = [file1, file2];
        const mergedTree = MergeStrategy.addOrReplaceFiles(existing, newTree);

        expect(mergedTree).toHaveLength(existing.length + newTree.length);
        expect(mergedTree.map((b) => b.name)).toEqual(
            existing.map((b) => b.name).concat(newTree.map((b) => b.name))
        );
    });

    test('should allow replacing files', async () => {
        const { existing, file2, new_data_old_name } = await setup();
        const newTree = [new_data_old_name, file2];

        const mergedTree = MergeStrategy.addOrReplaceFiles(existing, newTree);
        expect(mergedTree.map((b) => b.name)).toEqual(
            distinct(existing.map((b) => b.name).concat(newTree.map((b) => b.name)))
        );
    });
});

describe('(Root-) Storage', function () {
    let mockOps: MockOperations = new MockOperations();
    let storage: RootStorage = new RootStorage(mockOps);

    beforeEach(function () {
        mockOps = new MockOperations();
        storage = new RootStorage(mockOps);
    });

    test('should call FS writeBuffer to store file data', async function () {
        await storage.writeFile('path', data('data'), 'text/plain');
        expect(mockOps.calls.writeBuffer).toBe(1);
    });

    test('should use mkdir to create the destination path', async function () {
        await storage.writeFile('path', data('data'), 'text/plain');
        expect(mockOps.calls.mkdir).toBe(1);
    });

    test('should return a URL containing the file name', async function () {
        expect((await storage.fileURL('filename')).endsWith('filename')).toBe(true);
    });
});

describe('ObjectStorage', function () {
    const objectsDir = 'objects';
    let mockOps = new MockOperations();
    let storage: ObjectStorage = new ObjectStorage(mockOps, objectsDir);
    beforeEach(function () {
        mockOps = new MockOperations();
        storage = new ObjectStorage(mockOps, objectsDir);
    });

    test('should store hash-named files by paths & filenames', function () {
        const hash: string = 'lloonngghhaasshhnnuummbbeerr';
        const fullPath = filePathForHash(hash);
        const pathParts = fullPath.split('/');
        expect(pathParts.length).toBeGreaterThan(0);
        expect(hash.endsWith(pathParts[pathParts.length - 1])).toBe(true);
    });

    test('should use a single fs-level write for two identical writes when using caching', async function () {
        await storage.writeObject(data('data'), 'text/plain');
        await storage.writeObject(data('data'), 'text/plain');
        expect(mockOps.calls.writeBuffer).toBe(1);
    });

    test('should return the same hash for identical content', async function () {
        const hash1 = await storage.writeObject(data('data'), 'text/plain');
        const hash2 = await storage.writeObject(data('data'), 'text/plain');
        expect(hash1).toBe(hash2);
    });

    test('should return different hashes for different content', async function () {
        const hash1 = await storage.writeObject(data('data1'), 'text/plain');
        const hash2 = await storage.writeObject(data('data2'), 'text/plain');
        expect(hash1).not.toBe(hash2);
    });

    test('should read back the same content that was written', async function () {
        const saved = data('data');
        const hash = await storage.writeObject(saved, 'text/plain');
        const loaded = await storage.readBuffer(hash);
        expect(loaded.compare(saved)).toBe(0);
    });

    test('should support reading partial content', async function () {
        const saved = data('data');
        const hash = await storage.writeObject(saved, 'text/plain');
        const loaded = await storage.readBuffer(hash, 1, 3);
        expect(loaded.compare(Buffer.from(saved, 1))).toBe(0);
    });

    test('should return the buffer as text when read with readObject()', async function () {
        const saved = data('data');
        const hash = await storage.writeObject(saved, 'text/plain');
        const loaded = await storage.readObject(hash);
        expect(loaded).toBe('data');
    });

    test('should find the full hash from a partial one', async function () {
        const addString = (s: string) => storage.writeObject(data(s), 'text/plain');
        const hashes = await Promise.all([addString('1'), addString('2'), addString('3')]);
        const partial = hashes[0].slice(0, 10);

        const foundHash = await storage.findHash(partial);
        expect(foundHash).toBe(hashes[0]);
    });

    test('should return a plausible URL given a hash', async function () {
        const saved = data('data');
        const hash = await storage.writeObject(saved, 'text/plain');

        const url = await storage.hashURL(hash);
        const urlParts = url.split('/');

        expect(urlParts.length).toBeGreaterThan(1);
        expect(urlParts.find((part) => part.includes(objectsDir))).toBeTruthy();
        expect(hash.endsWith(urlParts[urlParts.length - 1])).toBe(true);
    });

    test('should return the same Tree that was stored', async function () {
        const tree = await makeTree(storage, 5);
        const treeBlob = await storage.addTree('/', tree);

        const restored = await storage.readTree(treeBlob.hash);
        expect(tree).toEqual(restored);
    });

    test('should generate the same hash for similar trees indendent of order', async function () {
        const tree1 = await makeTree(storage, 5);
        const tree2 = [...tree1].reverse();

        const treeBlob1 = await storage.addTree('/', tree1);
        const treeBlob2 = await storage.addTree('/', tree2);
        expect(treeBlob1.hash).toBe(treeBlob2.hash);
    });

    test('should return the same Commit that was stored', async function () {
        const commit = composeCommit('email', EMPTY_ROOT_HASH, null, 'message');
        const commitWithHash = await storage.writeCommit(commit);
        const restored = await storage.readCommit(commitWithHash.hash);
        expect(commit).toEqual(restored);
    });
});

describe('Shared functions', function () {
    let mockOps = new MockOperations();
    let storage: HashStorage = new HashStorage(mockOps);

    beforeEach(function () {
        mockOps = new MockOperations();
        storage = new HashStorage(mockOps);
    });

    test('should allow adding a file, storing it named according to its hash', async function () {
        const blob = await storage.objects.addFile(
            'anything-here/filename',
            data('data'),
            'text/plain'
        );

        expect(blob.name).toBe('filename');
        expect(mockOps.calls.writeBuffer).toBe(1);
        expect(await storage.objects.readBuffer(blob.hash)).toBeTruthy();
    });

    test('should allow adding a Tree, storing it named according to its hash', async function () {
        const nFiles = 3;
        const tree = await makeTree(storage.objects, nFiles);
        const blob = await storage.objects.addTree('anything-here/filename', tree);

        expect(blob.name).toBe('filename/');
        expect(mockOps.calls.writeBuffer).toBe(nFiles + 1);
        expect(await storage.objects.readTree(blob.hash)).toEqual(tree);
    });
});

describe('Storage interface USING REPOSITORY', () => {
    const setup = async () => {
        const mockOps = new MockOperations();
        const storage = new HashStorage(mockOps);
        const organizationId = 'uuid-org';
        const repo = new Repository(organizationId, storage.objects, null);
        return { storage, repo };
    };

    test('Should allow adding a new file', async () => {
        const { storage, repo } = await setup();
        const updatedRepo = await addFileToDir(storage, repo, '/dir/and/subdir/new_file');
        const newFileList = await updatedRepo.listAllFiles('/dir/and/subdir/');

        expect(newFileList).toHaveLength(1);
        expect(newFileList[0]?.name).toBe('/dir/and/subdir/new_file');
    });

    test('Should allow adding two files, adding to the dir', async () => {
        let { storage, repo } = await setup();
        repo = await addFileToDir(storage, repo, '/dir/and/subdir/first_file');
        repo = await addFileToDir(storage, repo, '/dir/and/subdir/second_file');

        const newFileList = await repo.listAllFiles('/dir/and/');
        expect(newFileList).toHaveLength(2);
        expect(newFileList.map(({ name }) => name)).toEqual([
            '/dir/and/subdir/first_file',
            '/dir/and/subdir/second_file',
        ]);
    });

    test('Should not allow adding same file twice', async () => {
        const { repo, storage } = await setup();
        const uploaded: Blob = await storage.objects.addFile('filename', data('data'));
        // Add the new Blobs to a directory Tree
        await repo.insertTree('dir/', [uploaded, uploaded]);
        const updatedRepo = await repo.commit('my@email.com');
        await storage.pushRepository(updatedRepo);
        const newFileList = await updatedRepo.listAllFiles('/dir/');
        expect(newFileList.length).toBe(1);
    });

    test('Should not allow adding two different files with the same name', async () => {
        const { repo, storage } = await setup();
        const uploaded: Blob[] = [
            await storage.objects.addFile('filename', data('data1')),
            await storage.objects.addFile('filename', data('data2')),
        ];
        // Add the new Blobs to a directory Tree
        await repo.insertTree('dir/', uploaded);
        const updatedRepo = await repo.commit('my@email.com');
        await storage.pushRepository(updatedRepo);
        const newFileList = await updatedRepo.listAllFiles('/dir/');
        expect(newFileList).toHaveLength(1);
    });

    test('Should add files with proper paths (strict typing prevents trailing slashes)', async () => {
        let { storage, repo } = await setup();
        repo = await addFileToDir(storage, repo, '/dir/first_file');
        repo = await addFileToDir(storage, repo, '/dir/second_file');

        const newFileList = await repo.listAllFiles('/dir/');
        expect(newFileList).toHaveLength(2);
        expect(newFileList.map(({ name }) => unixBasename(name))).toEqual([
            'first_file',
            'second_file',
        ]);
    });
});
