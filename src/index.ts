/**
 * hashstorage-ts - Content-addressable version-controlled file storage
 *
 * A Git-inspired storage system for files with:
 * - Content-based deduplication
 * - Full version history
 * - Multiple storage backends (local, cloud, memory)
 * - Tagging (named commits)
 *
 * @packageDocumentation
 * @public
 */

// ============================================================================
// Main API Classes
// ============================================================================

/**
 * Main storage coordinator
 * @public
 */
export { HashStorage } from './hashstorage';

/**
 * Repository for version-controlled file collections
 * @public
 */
export { Repository } from './repository';

/**
 * Object storage for hash-named content
 * @public
 */
export { ObjectStorage, RootStorage } from './filestorage';

// ============================================================================
// Filesystem Operations
// ============================================================================

/**
 * Filesystem operations interface
 * @public
 */
export type { Operations } from './filesystem';

/**
 * Filesystem operation implementations
 * @public
 *
 * For cloud storage (Azure, GCS, AWS S3, R2, B2), see examples/ directory
 */
export {
    MemoryFSOperations,
    JsonInMemoryFSOperations,
    LocalFSOperations,
    LocalWithROBackingFSOperations,
} from './filesystem';

// ============================================================================
// Core Types
// ============================================================================

/**
 * Core data types
 * @public
 */
export type {
    Blob,
    Tree,
    File,
    FSNode,
    Commit,
    CommitWithHash,
    CommitWithTags,
    Tags,
    RepoFile,
    RepoDir,
    RepoPath,
} from './types';
export type { TreeDiff } from './utils/treediff';

/**
 * Path conversion utilities
 * @public
 */
export { ensureRepoFile, ensureRepoDir, ensureRepoPath } from './types';

/**
 * Constants
 * @public
 */
export { JSON_MIME, EMPTY_ROOT_HASH } from './types';

// ============================================================================
// Logging
// ============================================================================

/**
 * Logger interface and implementations
 * @public
 */
export type { Logger } from './logger';
export { ConsoleLogger, WarningsLogger, NoOpLogger } from './logger';

// ============================================================================
// Error Handling
// ============================================================================

/**
 * Error types for typed error handling
 * @public
 */
export {
    HashStorageError,
    NotFoundError,
    ValidationError,
    StorageError,
    LockError,
    ConflictError,
} from './errors';

// ============================================================================
// Essential Utilities
// ============================================================================

/**
 * Concurrency control utilities
 * @public
 */
export type { Lock, LockFactory } from './utils/lock';
export {
    StandardLock,
    NoopLock,
    createLock,
    createNoopLock,
    createSharedLockFactory,
} from './utils/lock';

/**
 * Hash computation and verification
 * @public
 */
export { computeHash, computeTreeHash, maybeHash, isNotHash } from './types';

/**
 * Blob and tree utilities
 * @public
 */
export {
    makeBlob,
    cleanBlob,
    cleanTree,
    isBlobFile,
    isBlobDirectory,
    MergeStrategy,
} from './types';

/**
 * Tree comparison and diff utilities
 * @public
 */
export { compareTrees, commitMessage } from './utils/treediff';

/**
 * CLI utilities for local filesystem operations
 * @public
 */
export {
    localAssetsRepo,
    addLocal,
    fileTypeFromBuffer,
    clone_repository_blobs,
    checkout_working_tree,
} from './utils/cli';
