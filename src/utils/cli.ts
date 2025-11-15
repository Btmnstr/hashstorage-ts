import * as asyncfs from 'fs/promises';
import * as syncfs from 'fs';
import * as path from 'path';
import { HashStorage } from '../hashstorage';
import { Repository } from '../repository';
import { Blob, JSON_MIME, toRepoDir, toRepoFile } from '../types';
import { JsonInMemoryFSOperations } from '../filesystem';
import { ensureDirname, removeLeadingSlashes } from './path';
import { fileTypeFromBuffer } from './filetype';

/**
 * This file contains misc functions for implementation of CLI-tools.
 */

// Re-export fileTypeFromBuffer for backward compatibility
export { fileTypeFromBuffer } from './filetype';

async function glob(dir: string, filelist: string[] = []): Promise<string[]> {
    const files = await asyncfs.readdir(dir);

    for (const file of files) {
        const filepath = path.join(dir, file.normalize());
        const stat = await asyncfs.stat(filepath);
        if (stat.isDirectory()) {
            filelist = await glob(filepath, filelist);
        } else {
            filelist.push(path.join(dir, file));
        }
    }
    return filelist;
}

export async function localAssetsRepo(repoName: string, dirPath: string): Promise<Repository> {
    const storage = new HashStorage(new JsonInMemoryFSOperations());
    const repo = new Repository(repoName, storage.objects, null);
    const stat = await asyncfs.stat(dirPath);
    const baseDir = stat.isFile() ? path.dirname(dirPath) : dirPath;

    for (const filename of await glob(baseDir)) {
        const inRepoFilename = filename.replace(baseDir, '');
        const inRepoPath = ensureDirname(path.dirname(inRepoFilename));
        if (!path.dirname(inRepoFilename).startsWith('/.sta')) {
            const data = await asyncfs.readFile(filename);
            const { mime } = fileTypeFromBuffer(data) ?? { mime: 'application/octet-stream' };
            const blob = await storage.objects.addFile(inRepoFilename, data, mime);
            await repo.addBlobToPath(inRepoPath, blob);
        }
    }
    return repo.commit('local-files@localdomain', 'Temporary');
}

export async function addLocal(
    repository: Repository,
    srcPath: string,
    dstPathMap: (p: string) => string = (p) => p
): Promise<Blob> {
    const stat = await asyncfs.stat(srcPath);
    return stat.isDirectory()
        ? _addDir(repository, srcPath, dstPathMap)
        : _addFile(repository, srcPath, dstPathMap);
}

async function _addDir(
    repository: Repository,
    dirPath: string,
    dstPathMap: (p: string) => string
): Promise<Blob> {
    const dirEntries = await asyncfs.readdir(dirPath, { withFileTypes: true });
    const tree = await Promise.all(
        dirEntries
            .filter((entry) => entry.name !== '.sta')
            .map((entry) => addLocal(repository, path.join(dirPath, entry.name), dstPathMap))
    );
    return repository.storage.addTree(dstPathMap(dirPath), tree);
}

async function _addFile(
    repository: Repository,
    filePath: string,
    dstPathMap: (p: string) => string
): Promise<Blob> {
    // Read local file and add it to the repository
    const data = await asyncfs.readFile(filePath);
    return repository.addFile(toRepoFile(dstPathMap(filePath)), data);
}

export async function clone_repository_blobs(
    repository: Repository,
    local: HashStorage,
    progress_cb: ((index: number, total: number, filename: string) => void) | undefined = undefined
) {
    const copyBlob = async (blob: Blob, index: number, array: Blob[]) => {
        try {
            const data = await repository.storage.readBuffer(blob.hash);
            await local.objects.writeObject(data, blob.mime);
            if (progress_cb !== undefined) progress_cb(index, array.length, blob.name);
        } catch (e) {}
    };

    // Clone the head commit
    const headCommitData = await repository.storage.readBuffer(repository.headCommit.hash);
    await local.objects.writeObject(headCommitData, JSON_MIME);

    // Copy all source nodes (directories and files)
    const all_nodes = await repository.listAllNodes(toRepoDir('/'));
    return Promise.all(all_nodes.map(copyBlob));
}

export async function checkout_working_tree(
    repository: Repository,
    destDir: string,
    progress_cb: ((index: number, total: number, filename: string) => void) | undefined = undefined
) {
    const copyBlob = async (blob: Blob, index: number, array: Blob[]) => {
        try {
            const data = await repository.storage.readBuffer(blob.hash);
            const destFilePath = path.join(destDir, removeLeadingSlashes(blob.name));
            syncfs.mkdirSync(path.dirname(destFilePath), { recursive: true });
            syncfs.writeFileSync(destFilePath, data);
            if (progress_cb !== undefined) progress_cb(index, array.length, blob.name);
        } catch (e) {}
    };

    // Copy all source FILES (only)
    const files = await repository.listAllFiles(toRepoDir('/'));
    return Promise.all(files.map(copyBlob));
}
