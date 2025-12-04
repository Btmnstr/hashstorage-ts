/**
 * Basic usage example for hashstorage-ts
 *
 * This example demonstrates:
 * - Creating a storage instance
 * - Creating a repository
 * - Adding files
 * - Committing changes
 * - Listing files
 */

import { HashStorage, Repository, LocalFSOperations } from '../src/index';
import * as path from 'path';
import * as os from 'os';

async function main() {
    // Create a temporary directory for this example
    const tempDir = path.join(os.tmpdir(), 'hashstorage-example');
    console.log('Using storage directory:', tempDir);

    // Initialize storage with local filesystem
    const storage = new HashStorage(new LocalFSOperations(tempDir));

    // Get or create a repository
    const repoName = 'my-repo';
    const repo = await storage.findOrCreateRepository(repoName);
    console.log('Repository:', repoName);

    // Add some files
    const file1 = Buffer.from('Hello, World!');
    const file2 = Buffer.from('This is the second file');

    await repo.addFile('/documents/hello.txt', file1, 'text/plain');
    await repo.addFile('/documents/readme.txt', file2, 'text/plain');

    console.log('Added 2 files');

    // Commit the changes
    const updated = await repo.commit('user@example.com', 'Initial commit');
    console.log('Commit hash:', updated.headCommit.hash);

    // Push to storage
    await storage.pushRepository(updated);
    console.log('Pushed to storage');

    // List all files
    const files = await updated.listAllFiles('/');
    console.log('\nFiles in repository:');
    for (const file of files) {
        console.log(' -', file.name);
    }

    // Read file back
    const content = await updated.readFile('/documents/hello.txt');
    console.log('\nFile content:', content.toString());

    // Tag the commit
    await storage.addTag(updated.headCommit, 'v1.0.0');
    console.log('\nTagged commit as v1.0.0');

    // Retrieve by tag
    const tagged = await storage.findExistingRepository(repoName, 'v1.0.0');
    console.log('Retrieved repository at tag:', (await storage.getTags(tagged.headCommit))[0]);
}

main().catch(console.error);
