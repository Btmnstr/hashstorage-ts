/**
 * Array manipulation utilities
 * Functions for working with arrays, iteration, and collections.
 */

/** Remove duplicates from array */
export function distinct<T>(arr: T[]): T[] {
    return arr.filter((thing, index, self) => self.indexOf(thing) === index);
}

/** Remove duplicates based on key function */
export function distinctBy<T>(key: (val: T) => string, arr: T[]): T[] {
    const dict = arr.reduce(
        (acc, item) => {
            acc[key(item)] = item;
            return acc;
        },
        {} as { [k: string]: T }
    );
    return Object.values(dict);
}

/** Get first element of array */
export function first<T>(arr: T[] | null | undefined): T | null {
    return arr?.[0] ?? null;
}

/** Sort array by key function */
export function sortBy<T>(key: (val: T) => string, arr: T[]): T[] {
    return [...arr].sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
}

/** Extract names from array of objects */
export function mapNames<T extends { name: string }>(arr: T[]): string[] {
    return arr.map((item) => item.name);
}

/** Convert async iterable to array */
export async function iterToArray<T>(iter: AsyncIterable<T>, limit?: number): Promise<T[]> {
    const result: T[] = [];
    let count = 0;
    for await (const item of iter) {
        result.push(item);
        count++;
        if (limit !== undefined && count >= limit) break;
    }
    return result;
}
