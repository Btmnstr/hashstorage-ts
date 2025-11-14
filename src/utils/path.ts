/**
 * Path manipulation utilities
 * Functions for working with file paths and directory names.
 */

import type { RepoDir } from "../types";

/** Remove trailing slashes (forward and backslashes) from path */
export function removeTrailingSlashes(path: string): string {
	return path.replace(/[\\/]*$/, "");
}

/** Remove leading slashes (forward and backslashes) from path */
export function removeLeadingSlashes(path: string): string {
	return path.replace(/^[\\/]*\.?/, "");
}

/** Ensure path ends with exactly one slash (for directories) */
export function ensureDirname(path: string): RepoDir {
	if (path === "") return "/" as RepoDir;
	if (path === "/") return "/" as RepoDir;
	return (removeTrailingSlashes(path) + "/") as RepoDir;
}

/** Check if string looks like a directory name (ends with /) */
export function isDirectoryName(name: string): boolean {
	return name.endsWith("/");
}

/** Check if string looks like a file name (no trailing /) */
export function isFileName(name: string): boolean {
	return !isDirectoryName(name);
}

/** Check if directory is at root level (no parent) */
export function isDirectoryWithoutParent(dirName: string): boolean {
	return ["", "/", ".", "./"].includes(dirName);
}

/** Get the basename of a path (last component) */
export function unixBasename(path: string): string {
	path = resolvePath(path);
	if (["", "/", "./"].includes(path)) return path;
	path = removeTrailingSlashes(path);
	return path.split(/[\\/]/).pop() ?? path;
}

/** Get the directory name of a path (all but last component) */
export function unixDirname(path: string): string {
	path = resolvePath(path);
	const base = path.length > 0 && path[0] === "/" ? "/" : "";
	if (path.match(/^[^/]+\/?$/)) return base;
	const dirpart = removeTrailingSlashes(path).replace(/\/[^/]*$/, "");
	return dirpart === "" ? base : dirpart;
}

/** Get the first directory component of a path */
export function firstDir(path: string): RepoDir {
	path = removeLeadingSlashes(path);
	if (path.indexOf("/") < 0) return "/" as RepoDir;
	return ensureDirname(path.split("/")[0]);
}

/** Split path into directory and filename */
export function splitFilePath(fullPath: string): [RepoDir, string] {
	fullPath = resolvePath(fullPath);
	const dirPath = ensureDirname(removeLeadingSlashes(unixDirname(fullPath)));
	const fileName = unixBasename(fullPath);
	if (["", "/", "./"].includes(fileName)) return [dirPath, ""];
	return [dirPath, isDirectoryName(fullPath) ? ensureDirname(fileName) : fileName];
}

/** Resolve path (remove ./ and ../) */
export function resolvePath(path: string): string {
	// Remove any number of redundant dots or slashes at the start
	// (I.e. '//./file' turns into '/file')
	path = path.replace(/^[/.]*\//, "/");
	// Remove anything leading up to a double slash
	// (I.e. '/this/dir//file' turns into '/file')
	path = path.replace(/^.*\/\//, "/");
	// Remove any '/./', replacing them with a single '/'
	// (I.e. '/this/dir/./file' turns into '/this/dir/file')
	path = path.replace(/\/\.\//, "/");
	return path;
}

/** Check if string matches UUID pattern */
export function isUUID(str: string): boolean {
	const pattern = /^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
	return pattern.test(unixBasename(str));
}

/** Remove duplicates from array */
export function distinct<T>(arr: T[]): T[] {
	return arr.filter((thing, index, self) => self.indexOf(thing) === index);
}

/** Remove duplicates based on key function */
export function distinctBy<T>(key: (val: T) => string, arr: T[]): T[] {
	const dict = arr.reduce((acc, item) => {
		acc[key(item)] = item;
		return acc;
	}, {} as { [k: string]: T });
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

/** Extract name field from object */
export function byName<T extends { name: string }>(obj: T): string {
	return obj.name;
}

/** Extract dirname from object's name field */
export function byDirname<T extends { name: string }>(obj: T): string {
	return unixDirname(obj.name);
}

/** Create predicate matching name */
export function withName<T extends { name: string }>(name: string) {
	return (obj: T) => unixBasename(obj.name) === unixBasename(name);
}

/** Create predicate matching basename */
export function withBasename<T extends { name: string }>(name: string) {
	return (obj: T) => unixBasename(obj.name) === unixBasename(name);
}

/** Create predicate matching hash */
export function withHash<T extends { hash: string }>(hash: string) {
	return (obj: T) => obj.hash === hash;
}

/** Capitalize first letter of string */
export function capitalizeFirst(str: string): string {
	return str.charAt(0).toUpperCase() + str.slice(1);
}

/** String comparison for sorting (-1, 0, 1) */
export function cmpString(a: string, b: string): -1 | 0 | 1 {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Check if object is empty ({})
 * Type predicate that narrows type to empty object
 */
export function isEmptyObject(obj: any): obj is Record<string, never> {
	return obj && Object.keys(obj).length === 0 && obj.constructor === Object;
}

/** Extract names from array of objects */
export function mapNames<T extends { name: string }>(arr: T[]): string[] {
	return arr.map(item => item.name);
}

/** Convert async iterable to array */
export async function iterToArray<T>(
	iter: AsyncIterable<T>,
	limit?: number
): Promise<T[]> {
	const result: T[] = [];
	let count = 0;
	for await (const item of iter) {
		result.push(item);
		count++;
		if (limit !== undefined && count >= limit) break;
	}
	return result;
}
