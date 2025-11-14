/**
 * Simple TTL (Time-To-Live) cache implementation
 * @internal
 */

interface CacheEntry<T> {
    readonly value: T;
    readonly expiresAt: number;
}

/**
 * Simple in-memory cache with TTL support
 * @internal
 */
export class SimpleCache<T> {
    private readonly cache = new Map<string, CacheEntry<T>>();
    private readonly ttlMs: number;

    /**
     * Create a new cache with specified TTL
     * @param ttlSeconds - Time to live in seconds (default: 3 hours)
     */
    constructor(ttlSeconds: number = 60 * 60 * 3) {
        this.ttlMs = ttlSeconds * 1000;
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
export class NoCache<T> {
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
