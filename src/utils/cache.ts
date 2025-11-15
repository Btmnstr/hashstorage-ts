/**
 * Simple TTL (Time-To-Live) cache implementation
 * @internal
 */

interface CacheEntry<T> {
    readonly value: T;
    readonly expiresAt: number;
}

/**
 * Cache interface for storing and retrieving items
 * @internal
 */
export interface Cache<T> {
    /**
     * Get item from cache
     * @param key - Cache key
     * @returns The cached value or undefined if not found or expired
     */
    getItem(key: string): Promise<T | undefined>;

    /**
     * Set item in cache
     * @param key - Cache key
     * @param value - Value to cache
     */
    setItem(key: string, value: T): Promise<void>;

    /**
     * Clear all items from cache
     */
    clear(): void;

    /**
     * Get current cache size
     */
    get size(): number;
}

/**
 * Simple in-memory cache with TTL support
 * @internal
 */
export class SimpleCache<T> implements Cache<T> {
    private readonly cache = new Map<string, CacheEntry<T>>();
    private readonly ttlMs: number;
    private readonly maxItemSize: number;

    /**
     * Create a new cache with specified TTL and max item size
     * @param ttlSeconds - Time to live in seconds (default: 3 hours)
     * @param maxItemSize - Maximum size in bytes for cached items (default: 512KB). Only applies to Buffer items.
     */
    constructor(ttlSeconds: number = 60 * 60 * 3, maxItemSize: number = 1024 * 512) {
        this.ttlMs = ttlSeconds * 1000;
        this.maxItemSize = maxItemSize;
    }

    /**
     * Get item from cache
     * @param key - Cache key
     * @returns The cached value or undefined if not found or expired
     */
    async getItem(key: string): Promise<T | undefined> {
        const entry = this.cache.get(key);
        if (!entry) {
            return undefined;
        }

        if (Date.now() > entry.expiresAt) {
            // Expired, remove it
            this.cache.delete(key);
            return undefined;
        }

        return entry.value;
    }

    /**
     * Set item in cache
     * @param key - Cache key
     * @param value - Value to cache
     */
    async setItem(key: string, value: T): Promise<void> {
        // Skip caching if value is a Buffer larger than maxItemSize
        if (Buffer.isBuffer(value) && Buffer.byteLength(value) >= this.maxItemSize) {
            return;
        }

        this.cache.set(key, {
            value,
            expiresAt: Date.now() + this.ttlMs,
        });
    }

    /**
     * Clear all items from cache
     */
    clear(): void {
        this.cache.clear();
    }

    /**
     * Get current cache size
     */
    get size(): number {
        return this.cache.size;
    }

    /**
     * Remove expired entries (optional cleanup)
     */
    cleanup(): void {
        const now = Date.now();
        for (const [key, entry] of this.cache.entries()) {
            if (now > entry.expiresAt) {
                this.cache.delete(key);
            }
        }
    }
}

/**
 * No-op cache that doesn't store anything
 * @internal
 */
export class NoOpCache<T> implements Cache<T> {
    async getItem(_key: string): Promise<T | undefined> {
        return undefined;
    }

    async setItem(_key: string, _value: T): Promise<void> {
        // No-op
    }

    clear(): void {
        // No-op
    }

    get size(): number {
        return 0;
    }
}
