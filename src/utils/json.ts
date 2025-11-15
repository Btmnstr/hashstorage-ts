/**
 * JSON utilities
 */

type PlainObjectAtom = null | number | string | PlainObject;
type PlainDict = { [key: string]: PlainObjectAtom };
type PlainObject = PlainObjectAtom[] | PlainDict;

function isObject(obj: any): obj is PlainDict {
    return obj === Object(obj);
}

/**
 * Sort a plain object, ensuring all keys appear in alphabetical order.
 * Useful for consistent hashing.
 */
export function sortJson(obj: PlainObjectAtom): PlainObjectAtom {
    if (Array.isArray(obj)) {
        return (obj as PlainObjectAtom[]).sort().map(sortJson);
    } else if (isObject(obj)) {
        return Object.keys(obj)
            .sort()
            .reduce((result, key) => {
                result[key] = sortJson(obj[key]);
                return result;
            }, {} as PlainDict);
    }
    return obj;
}

/**
 * Create array of [index, element] tuples
 */
export function enumerate<T>(elements: T[]): (readonly [number, T])[] {
    if (elements == null) return [];
    return elements.map((el, index) => [index, el] as const);
}
