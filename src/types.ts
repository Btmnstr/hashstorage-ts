import * as path from 'path';
import { createHash } from 'node:crypto';
import { ValidationError } from './errors';
import {
    unixBasename,
    byName,
    ensureDirname,
    firstDir,
    isDirectoryName,
    isFileName,
    removeLeadingSlashes,
    resolvePath,
    distinctBy,
    iterToArray,
} from './utils';

// NOTE: Use a minimum and maximum of two 'p's in this string:
export const JSON_MIME = 'application/json' as const;

/**
 * Branded type for content hashes.
 * Prevents mixing regular strings with hash values.
 */
export type Hash = string & { readonly __brand: 'Hash' };

/**
 * Convert a string to a Hash type after validation.
 * Throws an error if the string is not a valid hash format.
 * Use this when you have a string that should be a hash.
 */
export function toHash(str: string, lengthLimit: number = 6): Hash {
    if (str.length < lengthLimit) {
        throw new ValidationError(`Hash too short: ${str.length} < ${lengthLimit}`, {
            value: str,
            actualLength: str.length,
            minimumLength: lengthLimit,
            suggestion: `Hash must be ${lengthLimit}-40 hex characters`,
        });
    }
    if (str.length > 40) {
        throw new ValidationError(`Hash too long: ${str.length} > 40 (SHA-1 max)`, {
            value: str,
            actualLength: str.length,
            maximumLength: 40,
            suggestion: 'Hash must be at most 40 hex characters (SHA-1)',
        });
    }
    const upper = str.toUpperCase();
    if (upper.match(/[^0-9A-F]/)) {
        throw new ValidationError(`Invalid hash characters: ${str}`, {
            value: str,
            suggestion: 'Hash must contain only hex characters (0-9, a-f)',
        });
    }
    if (!upper.match(/^[0-9A-F]{6,40}$/)) {
        throw new ValidationError(`Invalid hash format: ${str}`, {
            value: str,
            suggestion: 'Hash must be 6-40 hex characters',
        });
    }
    return str as Hash;
}

/**
 * Create a Hash from raw string without validation.
 * Only use when you're certain the string is a valid hash.
 */
export function unsafeToHash(str: string): Hash {
    return str as Hash;
}

/**
 * Sentinel value representing an invalid or non-existent hash.
 * Used for null previous commits, dummy data, etc.
 */
export const INVALID_HASH: Hash = unsafeToHash('');

/**
 * Branded type for file paths in repositories.
 * File paths must NOT end with '/'.
 * Uses UNIX-style path separators.
 */
export type RepoFile = string & { readonly __brand: 'RepoFile' };

/**
 * Branded type for directory paths in repositories.
 * Directory paths must end with '/' (except for root '/').
 * Uses UNIX-style path separators.
 */
export type RepoDir = string & { readonly __brand: 'RepoDir' };

/**
 * Union type representing any repository path.
 * Can be either a RepoFile or RepoDir.
 */
export type RepoPath = RepoFile | RepoDir;

/**
 * Convert a string to a RepoFile after validation.
 * Throws an error if the string ends with '/' (would be a directory).
 */
export function toRepoFile(str: string): RepoFile {
    // Normalize and resolve the path first
    const normalized = resolvePath(str);
    if (normalized.endsWith('/') && normalized !== '/') {
        throw new ValidationError(`RepoFile cannot end with '/': ${str}`, {
            value: str,
            suggestion: 'File paths must not end with /',
        });
    }
    // Root '/' is special - it's a directory, not a file
    if (normalized === '/' || normalized === '') {
        throw new ValidationError(`RepoFile cannot be root: ${str}`, {
            value: str,
            suggestion: 'Use a file path like /dir/file.txt',
        });
    }
    return normalized as RepoFile;
}

/**
 * Convert a string to a RepoDir after validation.
 * Throws if the path does not end with '/' (except for root '/').
 */
export function toRepoDir(str: string): RepoDir {
    const normalized = resolvePath(str);
    if (normalized === '' || normalized === '/') {
        return '/' as RepoDir;
    }
    if (!normalized.endsWith('/')) {
        throw new ValidationError(`RepoDir must end with '/': ${str}`, {
            value: str,
            suggestion: 'Directory paths must end with /',
        });
    }
    return normalized as RepoDir;
}

/**
 * Convert a string to a RepoPath, automatically detecting if it's a file or directory.
 * If the string ends with '/', creates a RepoDir, otherwise creates a RepoFile.
 */
export function toRepoPath(str: string): RepoPath {
    const normalized = resolvePath(str);
    if (normalized === '' || normalized === '/') {
        return '/' as RepoDir;
    }
    if (normalized.endsWith('/')) {
        return toRepoDir(str);
    }
    return toRepoFile(str);
}

/**
 * Extract the string value from a RepoPath.
 */
export function repoPathToString(path: RepoPath): string {
    return path as string;
}

/**
 * Ensure a value is a RepoFile. Accepts string or RepoFile.
 * Use in public API methods to allow string literals.
 */
export function ensureRepoFile(path: string | RepoFile): RepoFile {
    return typeof path === 'string' ? toRepoFile(path) : path;
}

/**
 * Ensure a value is a RepoDir. Accepts string or RepoDir.
 * Use in public API methods to allow string literals.
 * Normalizes by adding trailing slash if missing.
 */
export function ensureRepoDir(path: string | RepoDir): RepoDir {
    if (typeof path !== 'string') return path;
    return toRepoDir(ensureDirname(path));
}

/**
 * Ensure a value is a RepoPath. Accepts string or RepoPath.
 * Use in public API methods to allow string literals.
 */
export function ensureRepoPath(path: string | RepoPath): RepoPath {
    return typeof path === 'string' ? toRepoPath(path) : path;
}

// This is basically an abbreviated Multer.File:
export interface File {
    readonly originalname: string;
    readonly buffer: Buffer;
    readonly mimetype: string;
}

export interface Blob {
    readonly hash: Hash;
    readonly name: string; // Filename, no path. Directories end with '/'.
    readonly mime: string;
}
// Trees are arrays of Blobs. Think "directories are arrays of files."
export type Tree = Blob[];

export interface FSNode extends Blob {
    readonly contents: () => Promise<FSNode[]>;
}

export interface BlobWithURL extends Blob {
    readonly url: string;
}
export type TreeWithURLs = BlobWithURL[];

export interface Commit {
    readonly prev: Hash; // Commits are linked as a list (by hash)
    readonly author: string; // Commit-person's email address
    readonly time: number; // Timestamp, saved as Date.now()
    readonly message: string; // Optional commit message
    readonly tree: Hash; // The hash of the root Tree
}

export interface CommitWithHash extends Commit {
    readonly hash: Hash;
}

export interface Tags {
    [hash: string]: string[]; // Index signature must remain string for now
}

export interface CommitWithTags extends CommitWithHash {
    readonly tags: string[];
}

export interface Status {
    readonly status: string;
    readonly headHash: Hash;
    readonly rootHash: Hash;
    readonly commit: Commit | null;
}

export type MergeTrees = (current: Tree, newTree: Tree) => Tree;

/**
 * Calculate the hash for a buffer of bytes.
 * Currently using SHA1.
 */
export function computeHash(thing: Buffer): Hash {
    const sha1 = createHash('sha1');
    return unsafeToHash(sha1.update(thing).digest('hex'));
}

export function computeTreeHash<T extends Tree>(tree: T): Hash {
    const json = JSON.stringify(cleanTree(tree), undefined, 0);
    return computeHash(Buffer.from(json, 'utf-8'));
}

export const EMPTY_ROOT_HASH = computeTreeHash([]);
const EMPTY_DIR_BLOB = (name: string) => makeBlob(EMPTY_ROOT_HASH, name, JSON_MIME);
export const EMPTY_ROOT_BLOB = EMPTY_DIR_BLOB('/');

/**
 * Make sure 'dirPath' ends with exactly one slash if it's a directory
 */
export function cleanName(path: string): RepoPath {
    path = resolvePath(path);
    return isDirectoryName(path) ? ensureDirname(path) : (path as RepoFile);
}

/**
 * Clean the blob, removing any late additions and ensuring proper field ordering.
 */
export function cleanBlob(blob: Blob): Blob {
    const blobName = isDirectory(blob)
        ? ensureDirname(unixBasename(blob.name))
        : unixBasename(blob.name);
    return makeBlob(blob.hash, blobName.normalize(), isDirectory(blob) ? JSON_MIME : blob.mime);
}

/**
 * Convenience helper-function to compose a Commit object
 */
export function composeCommit(
    authorEmail: string,
    rootObject: Hash,
    previous: Hash | null,
    message?: string
): CommitWithHash {
    const commit = {
        prev: previous ?? INVALID_HASH,
        author: authorEmail.trim(),
        time: Date.now(),
        message: (message ?? '').trim(),
        tree: rootObject,
    };
    return { ...commit, hash: computeHash(Buffer.from(JSON.stringify(commit))) };
}

export const EMPTY_COMMIT = composeCommit('', EMPTY_ROOT_HASH, null, 'First commit');

/**
 * Check if string could be a hash (or a strangely named file)
 * Type predicate that narrows the type to Hash when true
 */
export function maybeHash(str: string | undefined, lengthLimit: number = 6): str is Hash {
    if (str === undefined) return false;
    try {
        toHash(str, lengthLimit);
        return true;
    } catch {
        return false;
    }
}

/**
 * Definitely not a hash
 */
export function isNotHash(str: string, lengthLimit: number = 6): boolean {
    return !maybeHash(str, lengthLimit);
}

/**
 * Check if string matches UUID pattern
 */
export function isUUID(str: string): boolean {
    const pattern = /^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    return pattern.test(unixBasename(str));
}

/**
 * Convenience helper function composing a Blob object
 */
export function makeBlob(hash: Hash, name: string, mime: string): Blob {
    return {
        hash: hash,
        name: name.replace(/\\$/, '').trim(),
        mime: mime.trim() ?? JSON_MIME,
    };
}

export function isValidBlob(b: Blob): boolean {
    return maybeHash(b.hash) && b.name !== '' && b.mime !== '';
}

function extract<T>(keys: readonly string[]) {
    return function (impure: T): T {
        return keys.reduce((a, key) => ({ ...a, [key]: (impure as any)[key] }), {}) as T;
    };
}

// These *functions* will remove any extra fields, extracting only the base
// type and its data (e.g. a Blob with its subtree added will be will become a
// pure Blob again, and a CommitWithHash will lose its hash.)
export const pureBlob = extract<Blob>(Object.keys(makeBlob(INVALID_HASH, '', '')));
export const pureCommit = extract<Commit>(
    Object.keys({ prev: INVALID_HASH, author: '', time: 0, message: '', tree: INVALID_HASH })
);

export function isBlobFile(blob: Blob): boolean {
    return isValidBlob(blob) && isFileName(blob.name);
}

export function isBlobDirectory(blob: Blob): boolean {
    return isValidBlob(blob) && isDirectoryName(blob.name);
}

/**
 * A significant difference between files and directories in this
 * implementation is that directories all get a trailing '/' added
 * to their listed file names. Simple, huh?
 */
export function isDirectory(blob: Blob): boolean {
    return isDirectoryName(blob.name);
}

// The "hash path" uses the two first digits as a directory
// while the rest is the filename. This helps keep the number
// of files per directory down.
export type HashPath = { dir: string; filename: string };

/**
 * In order to keep the number of files per directory limited, the
 * first two characters are used as a directory name, splitting the
 * total number of objects (files/commits/trees) into 256 different
 * directories.
 */
export function hashPath(hash: Hash): HashPath {
    return { dir: hash.slice(0, 2), filename: hash.slice(2) };
}

/**
 * Given an hash as a string, split it and combine as directories:
 */
export function filePathForHash(hash: Hash, separator?: string): string {
    const { dir, filename } = hashPath(hash);
    if (separator !== undefined) return [dir, filename].join(separator);
    return path.join(dir, filename);
}

/**
 * Given a path for a blob, split according to HashPath, extract the original hash.
 */
export function hashFromFilePath(fp: string): Hash {
    return toHash(fp.replace(/^.*\/([0-9a-f]{2})[\\/]([0-9a-f]{1,38}).*$/i, '$1$2').toLowerCase());
}

/**
 * String comparison for sorting (-1, 0, 1)
 */
export function cmpString(a: string, b: string): -1 | 0 | 1 {
    return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Make sure the given tree is sorted and contains only the Tree
 * fields, any additional fields like url removed.
 */
export function cleanTree(tree: Tree): Tree {
    // Apply a functions to ensure the blobs are clean (no slashes in filenames,
    // no spaces before or after the name, no additional object properties, etc)
    const tidyBlobs = tree.map(cleanBlob).filter(isValidBlob);

    // Make a compare-function for sort(), ordering first by name,
    // secondarily by hash, ensuring consisten ordering. (If the order
    // of the blobs changes, so does the hash for the Tree.)
    //
    const cmpFile = (a: Blob, b: Blob): -1 | 0 | 1 => {
        const nameOrder = cmpString(a.name, b.name);
        return nameOrder != 0 ? nameOrder : cmpString(a.hash, b.hash);
    };

    // Clean, remove, sort and only keep distinctly named files:
    return distinctBy(byName, tidyBlobs).sort(cmpFile);
}

export const prefixName = (prefix: string) => (blob: Blob) =>
    makeBlob(blob.hash, prefix + blob.name, blob.mime);

export function changeBlobName(nameChanger: (oldName: string) => string): (blob: Blob) => Blob {
    return (blob: Blob) => {
        const oldName = blob.name;
        const newName = nameChanger(oldName);
        // Make sure the type (directory or file) is preserved
        const finalName = newName.replace(/\/+$/, '') + (isDirectoryName(oldName) ? '/' : '');

        return { ...blob, name: finalName };
    };
}

/**
 * Given a Tree, return dict with the names as keys
 */

export function blobMapByName(tree: Tree): Map<string, Blob> {
    const dict = new Map<string, Blob>();
    for (const blob of tree) dict.set(blob.name.normalize(), blob);
    return dict;
}

/**
 * Given a Tree, return dict with the hashes as keys
 */
export function blobMapByHash(tree: Tree): Map<string, Blob[]> {
    const dict = new Map<string, Blob[]>();
    for (const blob of tree) dict.set(blob.hash, (dict.get(blob.hash) ?? []).concat(blob));
    return dict;
}

/**
 * The following three functions are file/directory "merge strategies."
 */
export const MergeStrategy = {
    addOrReplaceFiles: (current: Tree, newTree: Tree) =>
        [
            // Merge the two trees indexed by name, keeping the newTree version if there's a conflict
            ...new Map([
                ...blobMapByName(current).entries(),
                ...blobMapByName(newTree).entries(),
            ]).values(),
        ]
            .filter(isValidBlob)
            .map(pureBlob),
    replaceTree: (_current: Tree, newTree: Tree) => newTree,
} as const;

/**
 * Self-contained directory iterator: get one by calling Repository.root()
 */

export async function makeFSNode(
    readTree: (blob: Blob) => Promise<Tree>,
    blob: Blob,
    dirPath: string = ''
): Promise<FSNode> {
    if (isBlobDirectory(blob)) {
        // Lookup tree contents, either read from file or check "modified"
        const contents = () =>
            readTree({ ...blob, name: dirPath + blob.name }).then((tree) =>
                Promise.all(tree.map((b) => makeFSNode(readTree, b, dirPath + blob.name)))
            );
        return { ...blob, contents };
    }

    // For files, the extra functions are trivial:
    return { ...blob, contents: () => Promise.resolve([]) };
}

/**
 * Iterator generating a depth-first traversal of all nodes
 */
export async function* depthFirstNodes(
    node: FSNode,
    cwd: string
): AsyncIterableIterator<[string, FSNode]> {
    // Apply recursively for the contents() of the node (i.e. if direcory)
    for (const child of await node.contents()) {
        yield* depthFirstNodes(child, cwd + node.name);
    }
    // Then return the node itself
    yield [cwd, node];
}

/**
 * Iterator generating a breadth-first traversal of all nodes
 */
export async function* breadthFirstNodes(
    node: FSNode,
    cwd: string
): AsyncIterableIterator<[string, FSNode]> {
    // Starting point
    const children: [string, FSNode][] = (await node.contents()).map((node) => [cwd, node]);
    // While work left to do:
    while (children.length > 0) {
        [cwd, node] = children.shift() as [string, FSNode];
        yield [cwd, node];
        // Apply for the contents() of the node (i.e. if directory)
        for (const child of await node.contents()) {
            children.push([cwd + child.name, child]);
        }
    }
}

/**
 * Insert the full path to the node name field
 */
export function fullPath(item: [string, FSNode]): FSNode {
    const [cwd, node] = item;
    return { ...node, name: cleanName(cwd + node.name) };
}

/**
 * Depth-first order all nodes, join path + name for each node
 */
export async function listAllNodesFlat(node: FSNode, cwd: string = ''): Promise<Tree> {
    return (await iterToArray(depthFirstNodes(node, cwd))).map(fullPath);
}

/**
 * Find the first node matching the predicate() function
 */
export async function findNode(
    node: FSNode | undefined,
    path: string
): Promise<FSNode | undefined> {
    if (node === undefined) return undefined;
    path = removeLeadingSlashes(path);
    if (path === '' || isBlobFile(node)) return node;
    // Lookup the first directory of the path string
    const dirPart = firstDir(path);
    if (dirPart === '/') {
        return (await node.contents()).find((b) => unixBasename(b.name) === unixBasename(path));
    }
    const subDir = (await node.contents()).find(
        (b) => unixBasename(b.name) === unixBasename(dirPart)
    );
    // Recursively lookup the rest of the path
    return findNode(subDir, path.slice(dirPart.length));
}

export async function blobString(blob: Blob | FSNode): Promise<string> {
    if ('contents' in blob) {
        const names = (await blob.contents()).map((b) => b.name);
        return JSON.stringify({ ...blob, contents: names }, undefined, 2);
    }
    return JSON.stringify(blob, undefined, 2);
}

export const mimeIsVideo = (mime: string) => mime.startsWith('video/');
export const mimeIsImage = (mime: string) => mime.startsWith('image/');
export const blobIsVideo = ({ mime }: { mime: string }) => mimeIsVideo(mime);
export const blobIsImage = ({ mime }: { mime: string }) => mimeIsImage(mime);
