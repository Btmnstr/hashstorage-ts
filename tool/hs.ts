#!/usr/bin/env node
/**
 * hs - HashStorage CLI
 *
 * A git-like command-line interface for hashstorage-ts.
 *
 * Usage:
 *   npx tsx tool/hs.ts <command> [options]
 *
 * Commands:
 *   init [name]           Initialize a new repository
 *   clone <src> [dest]    Clone a repository
 *   add <path>...         Stage files for commit
 *   rm <path>...          Remove files from index
 *   status                Show repository status
 *   checkout [commit]     Check out a commit
 *   commit -m <message>   Create a commit
 *   log [-n count]        Show commit history
 *   reset                 Step back to previous commit
 *   push                  Push to remote storage
 *   pull                  Pull from remote storage
 *   tag [commit] [name]   Create or list tags
 *   ls [path]             List files
 *   cat <path|hash>       Output file contents
 *
 * Configuration (priority order):
 *   1. Command-line flags (--author, --remote)
 *   2. Environment variables (HS_AUTHOR, HS_REMOTE)
 *   3. Config file (.hs/config.json)
 */

import * as fs from 'fs';
import * as path from 'path';
import {
    HashStorage,
    Repository,
    LocalFSOperations,
    CommitWithHash,
    Blob,
    JSON_MIME,
    EMPTY_ROOT_HASH,
} from '../src/index';
import { compareTrees } from './treediff';
import { composeCommit } from '../src/types';
import {
    localAssetsRepo,
    addLocal,
    checkout_working_tree,
    clone_repository_blobs,
} from './cli-helper';

// =============================================================================
// Types
// =============================================================================

interface Config {
    name: string;
    author?: string;
    remote?: string;
    index?: string; // tree hash of staged changes
}

interface Options {
    author?: string;
    remote?: string;
    message?: string;
    count?: number;
    commit?: string;
}

// =============================================================================
// Constants
// =============================================================================

const HS_DIR = '.hs';
const CONFIG_FILE = 'config.json';
const VERSION = '0.1.0';

// =============================================================================
// Utility Functions
// =============================================================================

function removeLeadingSlash(p: string): string {
    return p.replace(/^\/+/, '');
}

function findRepoDir(): string | undefined {
    let dir = process.cwd();
    while (dir && dir !== '/') {
        if (fs.existsSync(path.join(dir, HS_DIR))) {
            return dir;
        }
        dir = path.dirname(dir);
    }
    return undefined;
}

function readConfig(repoDir: string): Config | undefined {
    const configPath = path.join(repoDir, HS_DIR, CONFIG_FILE);
    try {
        const data = fs.readFileSync(configPath, 'utf8');
        return JSON.parse(data) as Config;
    } catch {
        return undefined;
    }
}

function writeConfig(repoDir: string, config: Config): void {
    const configPath = path.join(repoDir, HS_DIR, CONFIG_FILE);
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}

function getAuthor(options: Options, config?: Config): string | undefined {
    return options.author ?? process.env.HS_AUTHOR ?? config?.author;
}

function getRemote(options: Options, config?: Config): string | undefined {
    return options.remote ?? process.env.HS_REMOTE ?? config?.remote;
}

function getStorage(hsDir: string): HashStorage {
    return new HashStorage(new LocalFSOperations(hsDir));
}

function getRemoteStorage(remotePath: string): HashStorage {
    if (remotePath.startsWith('azure://')) {
        throw new Error('Azure Blob storage not implemented. Use local paths.');
    }
    // Support file:// prefix or plain paths
    const fsPath = remotePath.replace(/^file:\/\//, '');
    return new HashStorage(new LocalFSOperations(fsPath));
}

function formatTime(timestamp: number): string {
    const date = new Date(timestamp);
    const now = Date.now();
    const diff = now - timestamp;

    if (diff < 60000) return 'just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)} minutes ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)} hours ago`;
    if (diff < 604800000) return `${Math.floor(diff / 86400000)} days ago`;

    return date.toISOString().slice(0, 10);
}

function shortHash(hash: string): string {
    return hash.slice(0, 10);
}

function exitError(message: string, code = 1): never {
    console.error(`Error: ${message}`);
    process.exit(code);
}

// =============================================================================
// Command Implementations
// =============================================================================

async function cmdInit(args: string[], options: Options): Promise<void> {
    const repoDir = process.cwd();

    if (findRepoDir() !== undefined) {
        exitError("Already inside a repository. Can't initialize here.");
    }

    const name = args[0] ?? path.basename(repoDir);
    const author = getAuthor(options) ?? 'unknown@localhost';
    const remote = getRemote(options);

    // Create .hs directory
    const hsDir = path.join(repoDir, HS_DIR);
    fs.mkdirSync(hsDir, { recursive: true });

    // Initialize storage
    const storage = getStorage(hsDir);

    // Create initial empty commit
    const initialCommit = composeCommit(author, EMPTY_ROOT_HASH, null, 'Initial commit');
    await storage.pushCommit(name, initialCommit);

    // Write config
    const config: Config = {
        name,
        author: getAuthor(options), // Store original (may be undefined)
        remote,
        index: EMPTY_ROOT_HASH,
    };
    writeConfig(repoDir, config);

    console.log(`Initialized empty repository '${name}'`);
    if (author) console.log(`  Author: ${author}`);
    if (remote) console.log(`  Remote: ${remote}`);
}

async function cmdAdd(args: string[], _options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    if (args.length === 0) {
        exitError('No files specified. Usage: hs add <path>...');
    }

    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    // Get or create index repository
    const headRepo = await storage.findExistingRepository(config!.name);
    const indexCommit = {
        ...headRepo.headCommit,
        tree: config!.index ?? headRepo.headCommit.tree,
    };
    const indexRepo = new Repository(config!.name, storage.objects, indexCommit);

    // Add each file/directory
    for (const arg of args) {
        const fullPath = path.resolve(repoDir!, arg);
        if (!fs.existsSync(fullPath)) {
            console.log(`  Skipping: ${arg} (not found)`);
            continue;
        }
        await addLocal(indexRepo, fullPath, (p) => p.replace(repoDir!, ''));
        console.log(`  Added: ${arg}`);
    }

    // Update index tree
    indexRepo.addModifiedDirs();
    const newIndex = await indexRepo.rootTreeHash();

    config!.index = newIndex;
    writeConfig(repoDir!, config!);
}

async function cmdRm(args: string[], _options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    if (args.length === 0) {
        exitError('No files specified. Usage: hs rm <path>...');
    }

    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    const headRepo = await storage.findExistingRepository(config!.name);
    const indexCommit = {
        ...headRepo.headCommit,
        tree: config!.index ?? headRepo.headCommit.tree,
    };
    const indexRepo = new Repository(config!.name, storage.objects, indexCommit);

    for (const arg of args) {
        const repoPath = arg.startsWith('/') ? arg : '/' + arg;
        try {
            await indexRepo.remove(repoPath);
            console.log(`  Removed: ${arg}`);
        } catch {
            console.log(`  Not found: ${arg}`);
        }
    }

    indexRepo.addModifiedDirs();
    const newIndex = await indexRepo.rootTreeHash();

    config!.index = newIndex;
    writeConfig(repoDir!, config!);
}

async function cmdStatus(_args: string[], options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    // Get repositories
    const headRepo = await storage.findExistingRepository(config!.name);
    const indexCommit = {
        ...headRepo.headCommit,
        tree: config!.index ?? headRepo.headCommit.tree,
    };
    const indexRepo = new Repository(config!.name, storage.objects, indexCommit);
    const workingRepo = await localAssetsRepo(config!.name, repoDir!);

    // Compare HEAD vs index (staged changes)
    const headFiles = await headRepo.listAllFiles('/');
    const indexFiles = await indexRepo.listAllFiles('/');
    const stagedDiff = compareTrees(headFiles, indexFiles);

    // Compare index vs working directory (unstaged changes)
    const workingFiles = await workingRepo.listAllFiles('/');
    const workingDiff = compareTrees(indexFiles, workingFiles);

    // Check remote status
    const remote = getRemote(options, config);
    if (remote) {
        try {
            const remoteStorage = getRemoteStorage(remote);
            const remoteRepo = await remoteStorage.findExistingRepository(config!.name);
            if (headRepo.headCommit.hash !== remoteRepo.headCommit.hash) {
                console.log('Your branch is ahead of remote.');
            }
        } catch {
            // Remote not available
        }
    }

    // Display staged changes
    console.log('Changes to be committed:');
    if (stagedDiff.added.length > 0) {
        console.log('  (new files)');
        stagedDiff.added.forEach((b) => console.log(`    ${removeLeadingSlash(b.name)}`));
    }
    if (stagedDiff.modified.length > 0) {
        console.log('  (modified)');
        stagedDiff.modified.forEach((b) => console.log(`    ${removeLeadingSlash(b.name)}`));
    }
    if (stagedDiff.deleted.length > 0) {
        console.log('  (deleted)');
        stagedDiff.deleted.forEach((b) => console.log(`    ${removeLeadingSlash(b.name)}`));
    }
    if (
        stagedDiff.added.length === 0 &&
        stagedDiff.modified.length === 0 &&
        stagedDiff.deleted.length === 0
    ) {
        console.log('  (none)');
    }

    // Display unstaged changes
    console.log('\nChanges not staged for commit:');
    if (workingDiff.modified.length > 0) {
        console.log('  (modified)');
        workingDiff.modified.forEach((b) => console.log(`    ${removeLeadingSlash(b.name)}`));
    }
    if (workingDiff.renamed.length > 0) {
        console.log('  (renamed/moved)');
        workingDiff.renamed.forEach((b) => console.log(`    ${removeLeadingSlash(b.name)}`));
    }
    if (workingDiff.modified.length === 0 && workingDiff.renamed.length === 0) {
        console.log('  (none)');
    }

    // Display untracked files
    const indexByName = new Map(indexFiles.map((b) => [b.name, b]));
    const untracked = workingFiles.filter((b) => !indexByName.has(b.name));
    if (untracked.length > 0) {
        console.log('\nUntracked files:');
        untracked.forEach((b) => console.log(`    ${removeLeadingSlash(b.name)}`));
    }
}

async function cmdCommit(_args: string[], options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const author = getAuthor(options, config);
    if (!author) {
        exitError('Author required. Use --author, HS_AUTHOR env var, or set in config.');
    }

    const message = options.message;
    if (!message) {
        exitError('Commit message required. Use -m <message>');
    }

    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    const headRepo = await storage.findExistingRepository(config!.name);

    // Check if there are staged changes
    if (!config!.index || config!.index === headRepo.headCommit.tree) {
        exitError('No changes staged for commit. Use: hs add <files>');
    }

    // Create new commit with the index tree and previous HEAD as parent
    const newCommit = composeCommit(
        author!,
        config!.index as any, // index tree hash
        headRepo.headCommit.hash, // previous commit
        message
    );

    // Push to local storage
    await storage.pushCommit(config!.name, newCommit);

    console.log(`[${shortHash(newCommit.hash)}] ${message}`);
    console.log(`  Author: ${author}`);
}

async function cmdLog(_args: string[], options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const count = options.count ?? 10;
    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    const repo = await storage.findExistingRepository(config!.name);

    let n = 0;
    for await (const commit of repo.log()) {
        if (n >= count) break;

        const isHead = n === 0 ? ' (HEAD)' : '';
        console.log(`${shortHash(commit.hash)}${isHead} - ${formatTime(commit.time)}`);
        console.log(`  Author: ${commit.author}`);
        if (commit.message) {
            console.log(`  ${commit.message}`);
        }
        console.log();
        n++;
    }
}

async function cmdCheckout(args: string[], _options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const commitSpec = args[0] ?? '@latest';
    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    const repo = await storage.findExistingRepository(config!.name, commitSpec);

    console.log(`Checking out ${shortHash(repo.headCommit.hash)}...`);
    await checkout_working_tree(repo, repoDir!, (i, total, name) => {
        console.log(`  ${removeLeadingSlash(name)}`);
    });

    // Update index to match checkout
    config!.index = repo.headCommit.tree;
    writeConfig(repoDir!, config!);
}

async function cmdReset(_args: string[], _options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    const repo = await storage.findExistingRepository(config!.name);

    if (!repo.headCommit.prev) {
        exitError('Already at initial commit');
    }

    const prevRepo = await repo.stepBack();
    if (!prevRepo) {
        exitError('Failed to step back');
    }

    console.log(`Reset to ${shortHash(prevRepo.headCommit.hash)}`);
    await checkout_working_tree(prevRepo, repoDir!);

    // Update HEAD and index
    await storage.root.writeHead(config!.name, prevRepo.headCommit.hash);
    config!.index = prevRepo.headCommit.tree;
    writeConfig(repoDir!, config!);
}

async function cmdLs(args: string[], options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const dirPath = args[0] ?? '/';
    const commitSpec = options.commit ?? '@latest';
    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    const repo = await storage.findExistingRepository(config!.name, commitSpec);
    const files = await repo.listAllFiles(dirPath);

    for (const blob of files) {
        console.log(`${shortHash(blob.hash)} ${removeLeadingSlash(blob.name)}`);
    }
}

async function cmdCat(args: string[], _options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    if (args.length === 0) {
        exitError('No file specified. Usage: hs cat <path|hash>');
    }

    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    const repo = await storage.findExistingRepository(config!.name);

    for (const arg of args) {
        try {
            // Try as hash first, then as path
            let data: Buffer;
            if (/^[a-f0-9]{6,40}$/.test(arg)) {
                data = await storage.objects.readBuffer(arg);
            } else {
                data = await repo.readFile(arg);
            }
            process.stdout.write(data);
        } catch {
            console.error(`Error: Cannot read '${arg}'`);
        }
    }
}

async function cmdTag(args: string[], _options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const hsDir = path.join(repoDir!, HS_DIR);
    const storage = getStorage(hsDir);

    // List tags if no arguments
    if (args.length === 0) {
        const tags = await storage.readTags();
        for (const [hash, names] of Object.entries(tags)) {
            for (const name of names) {
                console.log(`${shortHash(hash)} ${name}`);
            }
        }
        return;
    }

    // Create tag
    const [commitSpec, tagName] = args;
    if (!tagName) {
        exitError('Usage: hs tag <commit> <tagname>');
    }

    const commit = await storage.findCommit(commitSpec);
    if (!commit) {
        exitError(`Commit not found: ${commitSpec}`);
    }

    await storage.addTag(commit, tagName);
    console.log(`Tagged ${shortHash(commit.hash)} as '${tagName}'`);
}

async function cmdPush(_args: string[], options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const remote = getRemote(options, config);
    if (!remote) {
        exitError('No remote configured. Use --remote or set in config.');
    }

    const hsDir = path.join(repoDir!, HS_DIR);
    const localStorage = getStorage(hsDir);
    const remoteStorage = getRemoteStorage(remote!);

    const localRepo = await localStorage.findExistingRepository(config!.name);

    // Get remote repo (may not exist)
    let remoteCommitHashes = new Set<string>();
    try {
        const remoteRepo = await remoteStorage.findExistingRepository(config!.name);
        for await (const c of remoteRepo.log()) {
            remoteCommitHashes.add(c.hash);
        }
    } catch {
        // Remote repo doesn't exist yet
    }

    // Collect objects to push
    const objectsToWrite = new Map<string, Blob>();
    let commitCount = 0;
    let repo: Repository | null = localRepo;

    while (repo !== null) {
        if (remoteCommitHashes.has(repo.headCommit.hash)) break;
        commitCount++;

        // Add commit object
        objectsToWrite.set(repo.headCommit.hash, {
            name: 'commit',
            hash: repo.headCommit.hash,
            mime: JSON_MIME,
        });

        // Add all blobs
        for (const blob of await repo.listAllNodes('/')) {
            objectsToWrite.set(blob.hash, blob);
        }

        repo = await repo.stepBack();
    }

    // Write objects to remote
    let objCount = 0;
    for (const [hash, blob] of objectsToWrite) {
        if ((await remoteStorage.objects.findHash(hash)) !== undefined) continue;
        const data = await localStorage.objects.readBuffer(hash);
        await remoteStorage.objects.writeObject(data, blob.mime);
        objCount++;
    }

    // Update remote HEAD
    await remoteStorage.root.writeHead(config!.name, localRepo.headCommit.hash);

    console.log(`Pushed ${commitCount} commit(s), ${objCount} object(s) to ${remote}`);
}

async function cmdPull(_args: string[], options: Options): Promise<void> {
    const repoDir = findRepoDir();
    if (!repoDir) exitError('Not in a repository');

    const config = readConfig(repoDir!);
    if (!config) exitError('Invalid repository configuration');

    const remote = getRemote(options, config);
    if (!remote) {
        exitError('No remote configured. Use --remote or set in config.');
    }

    const hsDir = path.join(repoDir!, HS_DIR);
    const localStorage = getStorage(hsDir);
    const remoteStorage = getRemoteStorage(remote!);

    const localRepo = await localStorage.findExistingRepository(config!.name);
    const remoteRepo = await remoteStorage.findExistingRepository(config!.name);

    // Get local commit hashes
    const localCommitHashes = new Set<string>();
    for await (const c of localRepo.log()) {
        localCommitHashes.add(c.hash);
    }

    // Collect objects to pull
    const objectsToWrite = new Map<string, Blob>();
    let commitCount = 0;
    let canFastForward = false;
    let repo: Repository | null = remoteRepo;

    while (repo !== null) {
        if (repo.headCommit.hash === localRepo.headCommit.hash) {
            canFastForward = true;
        }
        if (localCommitHashes.has(repo.headCommit.hash)) break;
        commitCount++;

        objectsToWrite.set(repo.headCommit.hash, {
            name: 'commit',
            hash: repo.headCommit.hash,
            mime: JSON_MIME,
        });

        for (const blob of await repo.listAllNodes('/')) {
            objectsToWrite.set(blob.hash, blob);
        }

        repo = await repo.stepBack();
    }

    // Write objects to local
    let objCount = 0;
    for (const [hash, blob] of objectsToWrite) {
        if ((await localStorage.objects.findHash(hash)) !== undefined) continue;
        const data = await remoteStorage.objects.readBuffer(hash);
        await localStorage.objects.writeObject(data, blob.mime);
        objCount++;
    }

    console.log(`Pulled ${commitCount} commit(s), ${objCount} object(s) from ${remote}`);

    if (canFastForward && commitCount > 0) {
        await localStorage.root.writeHead(config!.name, remoteRepo.headCommit.hash);
        console.log('Fast-forward to ' + shortHash(remoteRepo.headCommit.hash));
    } else if (commitCount > 0) {
        console.log('Branches diverged. Remote HEAD: ' + shortHash(remoteRepo.headCommit.hash));
    }
}

async function cmdClone(args: string[], options: Options): Promise<void> {
    if (args.length === 0) {
        exitError('Usage: hs clone <source/reponame> [destination]');
    }

    const source = args[0];
    const dest = args[1] ?? path.basename(source);

    // Check if destination already exists
    if (fs.existsSync(dest)) {
        exitError(`Destination '${dest}' already exists`);
    }

    // Parse source path: /path/to/storage/reponame
    const parts = source.split('/');
    const repoName = parts.pop()!;
    const storagePath = parts.join('/') || '/';

    // Create destination directory
    fs.mkdirSync(dest, { recursive: true });
    const hsDir = path.join(dest, HS_DIR);
    fs.mkdirSync(hsDir, { recursive: true });

    // Get source repository
    const sourceStorage = getRemoteStorage(storagePath);
    let sourceRepo: Repository;

    try {
        sourceRepo = await sourceStorage.findExistingRepository(repoName);
    } catch {
        exitError(`No repository '${repoName}' found at '${storagePath}'`);
        return;
    }

    console.log(`Cloning '${repoName}' from ${source}...`);

    // Create local storage and clone blobs
    const localStorage = getStorage(hsDir);

    await clone_repository_blobs(sourceRepo, localStorage, (i, total, name) => {
        if (i % 10 === 0 || i === total - 1) {
            process.stdout.write(`\r  Copying objects: ${i + 1}/${total}`);
        }
    });
    console.log();

    // Create local repository reference
    await localStorage.pushCommit(repoName, sourceRepo.headCommit);

    // Write config
    const config: Config = {
        name: repoName,
        author: options.author ?? process.env.HS_AUTHOR,
        remote: storagePath,
        index: sourceRepo.headCommit.tree,
    };
    writeConfig(dest, config);

    // Checkout working tree
    console.log('Checking out files...');
    await checkout_working_tree(sourceRepo, dest);

    console.log(`Cloned into '${dest}'`);
}

// =============================================================================
// Argument Parsing
// =============================================================================

function parseArgs(argv: string[]): { command: string; args: string[]; options: Options } {
    const options: Options = {};
    const args: string[] = [];
    let command = '';

    let i = 0;
    while (i < argv.length) {
        const arg = argv[i];

        if (arg === '--help' || arg === '-h') {
            printHelp();
            process.exit(0);
        }

        if (arg === '--version' || arg === '-v') {
            console.log(`hs ${VERSION}`);
            process.exit(0);
        }

        if (arg === '--author' || arg === '-a') {
            options.author = argv[++i];
        } else if (arg === '--remote' || arg === '-r') {
            options.remote = argv[++i];
        } else if (arg === '--message' || arg === '-m') {
            options.message = argv[++i];
        } else if (arg === '--count' || arg === '-n') {
            options.count = parseInt(argv[++i], 10);
        } else if (arg === '--commit' || arg === '-c') {
            options.commit = argv[++i];
        } else if (arg.startsWith('-')) {
            console.error(`Unknown option: ${arg}`);
            process.exit(1);
        } else if (!command) {
            command = arg;
        } else {
            args.push(arg);
        }
        i++;
    }

    return { command, args, options };
}

function printHelp(): void {
    console.log(`hs - HashStorage CLI v${VERSION}

Usage: hs <command> [options] [arguments]

Commands:
  init [name]           Initialize a new repository
  clone <src> [dest]    Clone a repository
  add <path>...         Stage files for commit
  rm <path>...          Remove files from index
  status                Show repository status
  checkout [commit]     Check out a commit
  commit -m <message>   Create a commit
  log [-n count]        Show commit history
  reset                 Step back to previous commit
  push                  Push to remote storage
  pull                  Pull from remote storage
  tag [commit] [name]   Create or list tags
  ls [path]             List files in repository
  cat <path|hash>       Output file contents

Options:
  -a, --author <email>  Author for commits
  -r, --remote <path>   Remote storage path
  -m, --message <msg>   Commit message
  -n, --count <num>     Number of log entries (default: 10)
  -c, --commit <ref>    Commit reference (hash or tag)
  -h, --help            Show this help
  -v, --version         Show version

Configuration:
  Config file: .hs/config.json
  Environment: HS_AUTHOR, HS_REMOTE

Examples:
  hs init myrepo                    # Initialize new repository
  hs add file.txt src/              # Stage files
  hs commit -m "Initial commit"     # Create commit
  hs log                            # Show history
  hs clone /path/to/repo myrepo     # Clone repository
`);
}

// =============================================================================
// Main
// =============================================================================

async function main(): Promise<void> {
    const { command, args, options } = parseArgs(process.argv.slice(2));

    if (!command) {
        printHelp();
        process.exit(0);
    }

    try {
        switch (command) {
            case 'init':
                await cmdInit(args, options);
                break;
            case 'add':
                await cmdAdd(args, options);
                break;
            case 'rm':
                await cmdRm(args, options);
                break;
            case 'status':
                await cmdStatus(args, options);
                break;
            case 'commit':
                await cmdCommit(args, options);
                break;
            case 'log':
                await cmdLog(args, options);
                break;
            case 'checkout':
                await cmdCheckout(args, options);
                break;
            case 'reset':
                await cmdReset(args, options);
                break;
            case 'ls':
                await cmdLs(args, options);
                break;
            case 'cat':
                await cmdCat(args, options);
                break;
            case 'tag':
                await cmdTag(args, options);
                break;
            case 'push':
                await cmdPush(args, options);
                break;
            case 'pull':
                await cmdPull(args, options);
                break;
            case 'clone':
                await cmdClone(args, options);
                break;
            default:
                console.error(`Unknown command: ${command}`);
                console.error('Run "hs --help" for usage information.');
                process.exit(1);
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exit(1);
    }
}

main();
