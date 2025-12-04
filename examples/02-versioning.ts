/**
 * Version control example for hashstorage-ts
 *
 * This example demonstrates:
 * - Multiple commits
 * - Viewing history
 * - Navigating to previous versions
 */

import { HashStorage, Repository, MemoryFSOperations } from '../src/index';

async function main() {
    // Use in-memory storage for this example
    const storage = new HashStorage(new MemoryFSOperations());
    const repoName = 'versioned-repo';

    // Create repository
    let repo = await storage.findOrCreateRepository(repoName);

    // First commit
    await repo.addFile('/config.json', Buffer.from('{"version": 1}'), 'application/json');
    repo = await repo.commit('user@example.com', 'Add config v1');
    await storage.pushRepository(repo);
    console.log('Commit 1:', repo.headCommit.hash.substring(0, 8));

    // Second commit
    await repo.addFile('/config.json', Buffer.from('{"version": 2}'), 'application/json');
    await repo.addFile('/readme.md', Buffer.from('# README'), 'text/markdown');
    repo = await repo.commit('user@example.com', 'Update config to v2, add readme');
    await storage.pushRepository(repo);
    console.log('Commit 2:', repo.headCommit.hash.substring(0, 8));

    // Third commit
    await repo.addFile('/data.txt', Buffer.from('Some data'), 'text/plain');
    repo = await repo.commit('user@example.com', 'Add data file');
    await storage.pushRepository(repo);
    console.log('Commit 3:', repo.headCommit.hash.substring(0, 8));

    // View commit history
    console.log('\nCommit history:');
    let count = 0;
    for await (const commit of repo.log()) {
        console.log(`  ${commit.hash.substring(0, 8)} - ${commit.message}`);
        count++;
        if (count >= 10) break; // Limit to 10 commits
    }

    // Navigate to previous version
    const prev = await repo.stepBack();
    if (prev) {
        console.log('\nFiles in previous version:');
        const files = await prev.listAllFiles('/');
        for (const file of files) {
            console.log(' -', file.name);
        }
    }

    // Current version
    console.log('\nFiles in current version:');
    const currentFiles = await repo.listAllFiles('/');
    for (const file of currentFiles) {
        console.log(' -', file.name);
    }
}

main().catch(console.error);
