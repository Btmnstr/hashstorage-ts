# hashstorage-ts

Content-addressable version-controlled file storage for TypeScript/Node.js

A Git-inspired storage system providing:
- ✓ Content-based deduplication
- ✓ Full version history with commits
- ✓ Multiple storage backends (local filesystem, cloud storage, memory)
- ✓ Tagging ("named" commits)
- ✓ TypeScript-first with complete type definitions

## Installation

```bash
npm install hashstorage-ts
```

## Quick Start

```typescript
import { HashStorage, LocalFSOperations } from "hashstorage-ts";

// Initialize storage
const storage = new HashStorage(new LocalFSOperations("/path/to/storage"));

// Create or get repository
const repo = await storage.getRepository("my-repo");

// Add files
await repo.addFile("/documents/hello.txt", Buffer.from("Hello!"), "text/plain");

// Commit changes
const updated = await repo.commit("user@example.com", "Initial commit");

// Push to storage
await storage.pushRepository(updated);

// List files
const files = await updated.listAllFiles("/");
console.log(files);
```

## Features

### Content-Addressable Storage

Files are stored by their SHA-1 hash, providing automatic deduplication:

```typescript
// Same content = same hash = stored once
await repo.addFile("/doc1.txt", Buffer.from("Hello"));
await repo.addFile("/doc2.txt", Buffer.from("Hello")); // Not stored again
```

### Version History

Full Git-like commit history:

```typescript
// Make multiple commits
let repo = await storage.getRepository("my-repo");
await repo.addFile("/file.txt", Buffer.from("v1"));
repo = await repo.commit("user@example.com", "Version 1");

await repo.addFile("/file.txt", Buffer.from("v2"));
repo = await repo.commit("user@example.com", "Version 2");

// View history
for await (const commit of repo.log()) {
	console.log(commit.message, commit.time);
}
```

### Multiple Storage Backends

Choose your storage backend:

```typescript
// Local filesystem
new LocalFSOperations("/path/to/storage")

// In-memory (for testing)
new MemoryFSOperations()

// Cloud storage (requires @azure/storage-blob)
// new CloudFSOperations(accountURL, account, container, key, cdnURL)
```

### Tagging

Tag important commits:

```typescript
await storage.addTag(commit, "v1.0.0");
const tagged = await storage.getRepository("my-repo", "v1.0.0");
```

## API Documentation

### Public vs Internal API

This package provides two entry points:

**Public API** (recommended for all users):
```typescript
import { HashStorage, Repository } from "hashstorage-ts";
```
- Stable, well-documented API
- Semantic versioning guarantees
- Safe for production use

**Internal API** (advanced users only):
```typescript
import { FileStorage, makeTreeBlob } from "hashstorage-ts/internal";
```
- Includes internal implementation details
- May change without notice in minor versions
- Use only if you need specific internal functionality

Functions marked with `@internal` in the documentation may change between minor versions.

### HashStorage

Main storage coordinator:

- `getRepository(name, commitSpec?)` - Get or create repository
- `pushCommit(repoId, commit)` - Update repository HEAD
- `addTag(commit, tag)` - Tag a commit
- `getTags(commit)` - Get tags for commit
- `lookupHash(partial)` - Find full hash from partial

### Repository

Version-controlled file management:

- `addFile(path, data, mime)` - Add or update file
- `remove(path)` - Delete file
- `move(oldPath, newPath)` - Rename/move file
- `commit(email, message)` - Create commit
- `log()` - Iterate commit history
- `listAllFiles(dir)` - List all files
- `lookupFile(path)` - Find file by path

### Operations

Filesystem abstraction:

- `mkdir(path)` - Create directory
- `listFiles(path)` - List files
- `readBuffer(path, pos?, len?)` - Read file
- `writeBuffer(path, data, mime)` - Write file
- `composeAccessURL(path)` - Get access URL

## Examples

See the [examples/](./examples/) directory for more:

- `01-basic-usage.ts` - Basic file operations
- `02-versioning.ts` - Multiple commits and history

## Architecture

```
HashStorage
  ├─ RootStorage (HEAD references)
  └─ ObjectStorage (content-addressed files)
      └─ Operations (filesystem abstraction)
          ├─ LocalFSOperations
          ├─ MemoryFSOperations
          └─ CloudFSOperations (optional)

Repository
  └─ Commit (HEAD) ──> Commit ──> Commit
       └─> Tree (directory)
           ├─> Blob (file)
           └─> Blob (subdirectory)
               └─> Tree...
```

## Testing

```bash
npm test
npm run test:coverage
```

## Building

```bash
npm run build
```

## Requirements

- Node.js ≥ 18.0.0
- TypeScript ≥ 5.0 (for development)

## Optional Dependencies

- `@azure/storage-blob` - For cloud storage support

## License

MIT

## Contributing

Contributions welcome! Please open an issue or pull request.

## Credits

Originally developed as part of a larger project, extracted and published as a standalone library.
