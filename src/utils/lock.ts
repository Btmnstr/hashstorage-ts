import { EventEmitter } from 'events';

// See https://medium.com/trabe/synchronize-cache-updates-in-node-js-with-a-mutex-d5b395457138

/**
 * Lock interface for synchronizing concurrent operations
 * @public
 */
export interface Lock {
    acquire(): Promise<void>;
    release(): void;
}

/**
 * Factory function type for creating locks
 * @public
 */
export type LockFactory = () => Lock;

/**
 * Standard mutex lock implementation using EventEmitter
 * @public
 */
export class StandardLock implements Lock {
    protected _locked: boolean;
    protected readonly _ee: EventEmitter;

    constructor() {
        this._locked = false;
        this._ee = new EventEmitter();
    }

    async acquire(): Promise<void> {
        return new Promise<void>((resolve) => {
            // If nobody has the lock, take it and resolve immediately
            if (!this._locked) {
                // Safe because JS doesn't interrupt you on synchronous operations,
                // so no need for compare-and-swap or anything like that.
                this._locked = true;
                return resolve();
            }

            // Otherwise, wait until somebody releases the lock and try again
            const tryAcquire = () => {
                if (!this._locked) {
                    this._locked = true;
                    this._ee.removeListener('release', tryAcquire);
                    return resolve();
                }
            };
            this._ee.on('release', tryAcquire);
        });
    }

    release(): void {
        // Release the lock immediately
        this._locked = false;
        setImmediate(() => this._ee.emit('release'));
    }
}

/**
 * No-op lock implementation that doesn't actually lock
 * Useful for single-threaded scenarios or testing
 * @public
 */
export class NoopLock implements Lock {
    async acquire(): Promise<void> {
        // No-op
    }

    release(): void {
        // No-op
    }
}

/**
 * Creates a new standard lock instance
 * @returns A new StandardLock
 * @public
 */
export function createLock(): Lock {
    return new StandardLock();
}

/**
 * Creates a new no-op lock instance
 * @returns A new NoopLock
 * @public
 */
export function createNoopLock(): Lock {
    return new NoopLock();
}

/**
 * Creates a lock factory that always returns the same shared lock instance
 * Useful for backward compatibility or when all operations should be serialized
 * @param sharedLock - The lock instance to share across all calls
 * @returns A factory function that returns the shared lock
 * @public
 */
export function createSharedLockFactory(sharedLock: Lock): LockFactory {
    return () => sharedLock;
}
