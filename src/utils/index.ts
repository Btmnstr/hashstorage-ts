/**
 * Utility functions barrel file
 * Re-exports commonly used utilities from individual modules.
 */

// Array utilities
export { distinct, distinctBy, first, iterToArray, sortBy } from './array';

// Path utilities
export {
    byName,
    capitalizeFirst,
    ensureDirname,
    firstDir,
    isDirectoryName,
    isDirectoryWithoutParent,
    isEmptyObject,
    isFileName,
    removeLeadingSlashes,
    resolvePath,
    splitFilePath,
    unixBasename,
    unixDirname,
} from './path';

// Cache utilities
export type { Cache } from './cache';
export { NoOpCache, SimpleCache } from './cache';

// Lock utilities
export type { Lock, LockFactory } from './lock';
export {
    createLock,
    createNoopLock,
    createSharedLockFactory,
    NoopLock,
    StandardLock,
} from './lock';

// JSON utilities
export { sortJson } from './json';

// MIME utilities
export { mimeTypeFor } from './mime';

// File type utilities
export { fileTypeFromBuffer } from './filetype';

// Tree diff utilities
export type { TreeDiff } from './treediff';
export { commitMessage, compareTrees } from './treediff';
