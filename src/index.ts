/**
 * hashstorage-ts - Content-addressable version-controlled file storage
 *
 * A Git-inspired storage system for files with:
 * - Content-based deduplication
 * - Full version history
 * - Multiple storage backends (local, cloud, memory)
 * - Tagging (named commits)
 */

// Main classes
export { HashStorage, allRepoIds } from "./hashstorage";
export { Repository, BaseRepository } from "./repository";
export { ObjectStorage, RootStorage, commitIterator, makeTreeBlob } from "./filestorage";

// Filesystem implementations
export type { Operations } from "./filesystem";
export {
	MemoryFSOperations,
	JsonInMemoryFSOperations,
	LocalFSOperations,
	CloudFSOperations,
	LocalWithROBackingFSOperations,
} from "./filesystem";

// Types
export type {
	Blob,
	Tree,
	File,
	FSNode,
	BlobWithURL,
	TreeWithURLs,
	Commit,
	CommitWithHash,
	CommitWithTags,
	Tags,
	Status,
	MergeTrees,
	HashPath,
} from "./types";

// Constants
export { JSON_MIME, EMPTY_ROOT_HASH, EMPTY_ROOT_BLOB, EMPTY_COMMIT } from "./types";

// Utility functions
export {
	computeHash,
	computeTreeHash,
	composeCommit,
	makeBlob,
	cleanBlob,
	cleanTree,
	isDirectory,
	blobRepresentsFile,
	blobRepresentsDirectory,
	maybeHash,
	isNotHash,
	hashPath,
	filePathForHash,
	hashFromFilePath,
	removeExtension,
	blobsByName,
	blobsByHash,
	makeFSNode,
	depthFirstNodes,
	bredthFirstNodes,
	listAllNodesFlat,
	lookupNode,
	MergeStrategy,
} from "./types";

// Tree comparison
export type { TreeDiff } from "./treediff";
export { compareTrees, commitMessage } from "./treediff";

// Local filesystem helpers
export {
	localAssetsRepo,
	addLocal,
	fileTypeFromBuffer,
	clone_repository_blobs,
	checkout_working_tree,
} from "./localhelpers";

// Lock (for advanced usage)
export { Lock } from "./lock";

// Utilities (re-export for convenience)
export * as PathUtils from "./utils/path";
export * as JsonUtils from "./utils/json";
