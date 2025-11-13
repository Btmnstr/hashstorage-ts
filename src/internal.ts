/**
 * Internal API - All exports including internal implementation details
 *
 * @packageDocumentation
 * @module internal
 *
 * WARNING: This module exports internal implementation details that may change
 * without notice. Use at your own risk. For stable public API, import from the main module.
 */

// Re-export everything from the public API
export * from "./index";

// Additional internal exports not in public API

// Internal storage implementations
export { FileStorage, defaultMimeTypeFor, makeFileBlob, makeTreeBlob } from "./filestorage";
export { BaseRepository } from "./repository";

// Internal utilities
export * as CacheUtils from "./utils/cache";
export * as MimeUtils from "./utils/mime";

// Internal type utilities
export {
    pureBlob,
    pureCommit,
} from "./types";
