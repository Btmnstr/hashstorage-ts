/**
 * Base error class for all HashStorage errors.
 *
 * All custom errors in the HashStorage library extend from this base class,
 * allowing consumers to catch all HashStorage-specific errors with a single catch block.
 */
export class HashStorageError extends Error {
    constructor(
        message: string,
        public readonly context?: Record<string, any>
    ) {
        super(message);
        this.name = this.constructor.name;
        // Maintains proper stack trace for where error was thrown (V8 only)
        if (Error.captureStackTrace) {
            Error.captureStackTrace(this, this.constructor);
        }
    }
}

/**
 * Thrown when a requested resource cannot be found.
 *
 * Examples:
 * - Repository does not exist
 * - Commit hash not found
 * - File or tree not found in storage
 * - Object hash not found
 */
export class NotFoundError extends HashStorageError {
    constructor(message: string, context?: Record<string, any>) {
        super(message, context);
    }
}

/**
 * Thrown when data validation fails.
 *
 * Examples:
 * - Hash mismatch when writing blobs
 * - Invalid commit structure
 * - Malformed JSON in tree or commit objects
 * - Invalid repository identifier format
 */
export class ValidationError extends HashStorageError {
    constructor(message: string, context?: Record<string, any>) {
        super(message, context);
    }
}

/**
 * Thrown when storage operations fail.
 *
 * Examples:
 * - File system read/write errors
 * - Cloud storage API failures
 * - Permission denied errors
 * - Disk full or quota exceeded
 */
export class StorageError extends HashStorageError {
    constructor(message: string, context?: Record<string, any>) {
        super(message, context);
    }
}

/**
 * Thrown when lock acquisition or release fails.
 *
 * Examples:
 * - Lock timeout when trying to acquire repository lock
 * - Deadlock detected
 * - Lock released by wrong holder
 */
export class LockError extends HashStorageError {
    constructor(message: string, context?: Record<string, any>) {
        super(message, context);
    }
}

/**
 * Thrown when a conflict is detected during repository operations.
 *
 * Examples:
 * - Attempting to push a commit when HEAD has diverged
 * - Merge conflicts when combining trees
 * - Concurrent modification detected
 */
export class ConflictError extends HashStorageError {
    constructor(message: string, context?: Record<string, any>) {
        super(message, context);
    }
}
