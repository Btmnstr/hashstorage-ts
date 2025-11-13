import * as asyncfs from "fs/promises";
import * as syncfs from "fs";
import * as path from "path";
import { HashStorage } from "./hashstorage";
import { Repository } from "./repository";
import { Blob, JSON_MIME } from "./types";
import { JsonInMemoryFSOperations } from "./filesystem";
import { ensureDirname, removeLeadingSlashes } from "./utils/path";


/**
 * This file contains misc functions for implementation of CLI-tools.
 */

async function glob(dir: string, filelist: string[] = []): Promise<string[]> {
    const files = await asyncfs.readdir(dir);

    for (const file of files) {
        const filepath = path.join(dir, file.normalize());
        const stat = await asyncfs.stat(filepath);
        if (stat.isDirectory()) {
            filelist = await glob(filepath, filelist);
        } else {
            filelist.push(path.join(dir, file));
        }
    }
    return filelist;
}

export async function localAssetsRepo(repoName: string, dirPath: string): Promise<Repository> {
    const storage = new HashStorage(new JsonInMemoryFSOperations());
    const repo = new Repository(repoName, storage.objects, null);
    const stat = await asyncfs.stat(dirPath);
    const baseDir = stat.isFile() ? path.dirname(dirPath) : dirPath;

    for (const filename of await glob(baseDir)) {
        const inRepoFilename = filename.replace(baseDir, "");
        const inRepoPath = ensureDirname(path.dirname(inRepoFilename));
        if (!path.dirname(inRepoFilename).startsWith("/.sta")) {
            const data = await asyncfs.readFile(filename);
            const { mime } = fileTypeFromBuffer(data) ?? { mime: "application/octet-stream" };
            const blob = await storage.objects.addFile(inRepoFilename, data, mime);
            await repo.addBlobToPath(inRepoPath, blob);
        }
    }
    return repo.commit("local-files@localdomain", "Temporary");
}

export async function addLocal(
    repository: Repository,
    srcPath: string,
    dstPathMap: (p: string) => string = p => p
): Promise<Blob> {
    const stat = await asyncfs.stat(srcPath);
    return stat.isDirectory()
        ? _addDir(repository, srcPath, dstPathMap)
        : _addFile(repository, srcPath, dstPathMap);
}

async function _addDir(
    repository: Repository,
    dirPath: string,
    dstPathMap: (p: string) => string
): Promise<Blob> {
    const dirEntries = await asyncfs.readdir(dirPath, { withFileTypes: true });
    const tree = await Promise.all(
        dirEntries
            .filter(entry => entry.name !== ".sta")
            .map(entry => addLocal(repository, path.join(dirPath, entry.name), dstPathMap))
    );
    return repository.storage.addTree(dstPathMap(dirPath), tree);
}

async function _addFile(
    repository: Repository,
    filePath: string,
    dstPathMap: (p: string) => string
): Promise<Blob> {
    // Read local file and add it to the repository
    const data = await asyncfs.readFile(filePath);
    return repository.addFile(dstPathMap(filePath), data);
}

function mask(buffer: Buffer, maskBytes: number[]): Buffer {
    if (buffer.length < maskBytes.length) return buffer;
    let result = new Uint8Array(maskBytes.length);
    for (let i = 0; i < maskBytes.length; i++) {
        result[i] = buffer.readUInt8(i) & maskBytes[i];
    }
    return Buffer.from(result);
}

function check(buffer: Buffer, compareTo: number[]): boolean {
    if (buffer.length < compareTo.length) return false;
    for (let i = 0; i < compareTo.length; i++) {
        if (buffer.readUInt8(i) !== compareTo[i]) return false;
    }
    return true;
}

function checkString(buffer: Buffer, compareTo: string): boolean {
    return buffer.subarray(0, compareTo.length).toString("latin1") === compareTo;
}

export function fileTypeFromBuffer(buffer: Buffer): { ext: string; mime: string } | undefined {
    if (!(buffer?.length >= 1)) {
        return undefined;
    }

    if (checkString(buffer, "[") || checkString(buffer, "{")) {
        try {
            JSON.parse(buffer.toString("utf8"));
            return { ext: "json", mime: "application/json" };
        } catch (_e) {
            // Not JSON, continue checking other types
        }
    }

    if (checkString(buffer, "-----BEGIN PGP MESSAGE-----")) {
        return { ext: "pgp", mime: "application/pgp-encrypted" };
    }

    if (checkString(buffer, "BEGIN:")) {
        if (checkString(buffer.subarray(6), "VCARD")) {
            return { ext: "vcf", mime: "text/vcard" };
        }

        if (checkString(buffer.subarray(6), "VCALENDAR")) {
            return { ext: "ics", mime: "text/calendar" };
        }
    }

    if (check(buffer, [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a])) {
        // JPEG-2000 family
        const subtype = buffer.subarray(20, 24).toString("ascii");
        switch (subtype) {
            case "jp2 ":
                return { ext: "jp2", mime: "image/jp2" };
            case "jpx ":
                return { ext: "jpx", mime: "image/jpx" };
            case "jpm ":
                return { ext: "jpm", mime: "image/jpm" };
            case "mjp2":
                return { ext: "mj2", mime: "image/mj2" };
            default:
                return undefined;
        }
    }

    if (
        check(buffer, [0xff, 0x0a]) ||
        check(buffer, [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a])
    ) {
        return { ext: "jxl", mime: "image/jxl" };
    }

    if (check(buffer, [0x4f, 0x54, 0x54, 0x4f, 0x00])) {
        return { ext: "otf", mime: "font/otf" };
    }

    if (checkString(buffer, "{\\rtf")) {
        return { ext: "rtf", mime: "application/rtf" };
    }

    if (check(buffer, [0x46, 0x4c, 0x56, 0x01])) {
        return { ext: "flv", mime: "video/x-flv" };
    }

    if (checkString(buffer, "<?xml ")) {
        return { ext: "xml", mime: "application/xml" };
    }

    if (check(buffer, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
        return { ext: "7z", mime: "application/x-7z-compressed" };
    }

    if (
        check(buffer, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x7]) &&
        (buffer[6] === 0x0 || buffer[6] === 0x1)
    ) {
        return { ext: "rar", mime: "application/x-rar-compressed" };
    }

    if (checkString(buffer, "solid ")) {
        return { ext: "stl", mime: "model/stl" };
    }

    if (checkString(buffer, "BLENDER")) {
        return { ext: "blend", mime: "application/x-blender" };
    }

    if (check(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return { ext: "png", mime: "image/png" };
    }

    if (check(buffer, [0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00])) {
        return { ext: "glb", mime: "model/gltf-binary" };
    }

    if (checkString(buffer.subarray(8), "WEBP")) {
        return { ext: "webp", mime: "image/webp" };
    }

    // Musepack, SV8
    if (checkString(buffer, "MPCK")) {
        return { ext: "mpc", mime: "audio/x-musepack" };
    }

    if (checkString(buffer, "FORM")) {
        return { ext: "aif", mime: "audio/aiff" };
    }

    if (checkString(buffer, "icns")) {
        return { ext: "icns", mime: "image/icns" };
    }

    if (check(buffer, [0x50, 0x4b, 0x3, 0x4])) {
        return { ext: "zip", mime: "application/zip" };
    }

    if (checkString(buffer, "OggS")) {
        // This is an OGG container
        const subtype = buffer.subarray(28);

        // Needs to be before `ogg` check
        if (check(subtype, [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64])) {
            return { ext: "opus", mime: "audio/opus" };
        }

        // If ' theora' in header.
        if (check(subtype, [0x80, 0x74, 0x68, 0x65, 0x6f, 0x72, 0x61])) {
            return { ext: "ogv", mime: "video/ogg" };
        }

        // If '\x01video' in header.
        if (check(subtype, [0x01, 0x76, 0x69, 0x64, 0x65, 0x6f, 0x00])) {
            return { ext: "ogm", mime: "video/ogg" };
        }

        // If ' FLAC' in header  https://xiph.org/flac/faq.html
        if (check(subtype, [0x7f, 0x46, 0x4c, 0x41, 0x43])) {
            return { ext: "oga", mime: "audio/ogg" };
        }

        // 'Speex  ' in header https://en.wikipedia.org/wiki/Speex
        if (check(subtype, [0x53, 0x70, 0x65, 0x65, 0x78, 0x20, 0x20])) {
            return { ext: "spx", mime: "audio/ogg" };
        }

        // If '\x01vorbis' in header
        if (check(subtype, [0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73])) {
            return { ext: "ogg", mime: "audio/ogg" };
        }

        // Default OGG container https://www.iana.org/assignments/media-types/application/ogg
        return { ext: "ogx", mime: "application/ogg" };
    }

    if (
        checkString(buffer.subarray(4), "ftyp") &&
        (buffer[8] & 0x60) !== 0x00 // Brand major, first character ASCII?
    ) {
        const brandMajor = buffer.toString("binary", 8, 12).replace("\0", " ").trim();
        switch (brandMajor) {
            case "avif":
            case "avis":
                return { ext: "avif", mime: "image/avif" };
            case "mif1":
                return { ext: "heic", mime: "image/heif" };
            case "msf1":
                return { ext: "heic", mime: "image/heif-sequence" };
            case "heic":
            case "heix":
                return { ext: "heic", mime: "image/heic" };
            case "hevc":
            case "hevx":
                return { ext: "heic", mime: "image/heic-sequence" };
            case "qt":
                return { ext: "mov", mime: "video/quicktime" };
            case "M4V":
            case "M4VH":
            case "M4VP":
                return { ext: "m4v", mime: "video/x-m4v" };
            case "M4P":
                return { ext: "m4p", mime: "video/mp4" };
            case "M4B":
                return { ext: "m4b", mime: "audio/mp4" };
            case "M4A":
                return { ext: "m4a", mime: "audio/x-m4a" };
            case "F4V":
                return { ext: "f4v", mime: "video/mp4" };
            case "F4P":
                return { ext: "f4p", mime: "video/mp4" };
            case "F4A":
                return { ext: "f4a", mime: "audio/mp4" };
            case "F4B":
                return { ext: "f4b", mime: "audio/mp4" };
            case "crx":
                return { ext: "cr3", mime: "image/x-canon-cr3" };
            default:
                if (brandMajor.startsWith("3g")) {
                    if (brandMajor.startsWith("3g2")) {
                        return { ext: "3g2", mime: "video/3gpp2" };
                    }

                    return { ext: "3gp", mime: "video/3gpp" };
                }

                return { ext: "mp4", mime: "video/mp4" };
        }
    }

    if (
        checkString(buffer, "wOFF") &&
        (check(buffer.subarray(4), [0x00, 0x01, 0x00, 0x00]) ||
            checkString(buffer.subarray(4), "OTTO"))
    ) {
        return { ext: "woff", mime: "font/woff" };
    }

    if (
        checkString(buffer, "wOF2") &&
        (check(buffer.subarray(4), [0x00, 0x01, 0x00, 0x00]) ||
            checkString(buffer.subarray(4), "OTTO"))
    ) {
        return { ext: "woff2", mime: "font/woff2" };
    }

    if (checkString(buffer, "fLaC")) {
        return { ext: "flac", mime: "audio/x-flac" };
    }

    if (checkString(buffer, "%PDF")) {
        // Assume this is just a normal PDF
        return { ext: "pdf", mime: "application/pdf" };
    }

    if (check(buffer, [0x00, 0x61, 0x73, 0x6d])) {
        return { ext: "wasm", mime: "application/wasm" };
    }

    // https://github.com/threatstack/libmagic/blob/master/magic/Magdir/matroska
    if (check(buffer, [0x1a, 0x45, 0xdf, 0xa3])) {
        return { ext: "mkv", mime: "video/x-matroska" };
    }

    // RIFF file format which might be AVI, WAV, QCP, etc
    if (check(buffer, [0x52, 0x49, 0x46, 0x46])) {
        if (check(buffer.subarray(8), [0x41, 0x56, 0x49])) {
            return { ext: "avi", mime: "video/vnd.avi" };
        }

        if (check(buffer.subarray(8), [0x57, 0x41, 0x56, 0x45])) {
            return { ext: "wav", mime: "audio/vnd.wave" };
        }
    }

    if (checkString(buffer, "SQLi")) {
        return { ext: "sqlite", mime: "application/x-sqlite3" };
    }

    if (check(buffer, [0xc5, 0xd0, 0xd3, 0xc6])) {
        return { ext: "eps", mime: "application/eps" };
    }

    if (check(buffer, [0xff, 0xd8, 0xff])) {
        if (check(buffer.subarray(3), [0xf7])) {
            // JPG7/SOF55, indicating a ISO/IEC 14495 / JPEG-LS file
            return { ext: "jls", mime: "image/jls" };
        }
        return { ext: "jpg", mime: "image/jpeg" };
    }

    if (check(buffer, [0xef, 0xbb, 0xbf])) {
        // Strip off UTF-8-BOM
        return fileTypeFromBuffer(buffer.subarray(3));
    }

    if (check(buffer, [0x47, 0x49, 0x46])) {
        return { ext: "gif", mime: "image/gif" };
    }

    if (check(buffer, [0x1f, 0x8b, 0x8])) {
        return { ext: "gz", mime: "application/gzip" };
    }

    if (check(buffer, [0x42, 0x5a, 0x68])) {
        return { ext: "bz2", mime: "application/x-bzip2" };
    }

    if (check(buffer, [0x42, 0x4d])) {
        return { ext: "bmp", mime: "image/bmp" };
    }

    if (check(buffer, [0x25, 0x21])) {
        if (
            checkString(buffer.subarray(2), "PS-Adobe-") &&
            checkString(buffer.subarray(14), " EPSF-")
        ) {
            return { ext: "eps", mime: "application/eps" };
        }

        return { ext: "ps", mime: "application/postscript" };
    }

    if (
        check(buffer, [0x50, 0x4b]) &&
        (buffer[2] === 0x3 || buffer[2] === 0x5 || buffer[2] === 0x7) &&
        (buffer[3] === 0x4 || buffer[3] === 0x6 || buffer[3] === 0x8)
    ) {
        return { ext: "zip", mime: "application/zip" };
    }

    if (check(buffer, [0x49, 0x49]) || check(buffer, [0x4d, 0x4d])) {
        return { ext: "tiff", mime: "image/tiff" };
    }

    // `mov` format variants
    if (
        check(buffer.subarray(4), [0x66, 0x72, 0x65, 0x65]) || // `free`
        check(buffer.subarray(4), [0x6d, 0x64, 0x61, 0x74]) || // `mdat` MJPEG
        check(buffer.subarray(4), [0x6d, 0x6f, 0x6f, 0x76]) || // `moov`
        check(buffer.subarray(4), [0x77, 0x69, 0x64, 0x65]) // `wide`
    ) {
        return { ext: "mov", mime: "video/quicktime" };
    }

    // -- Unsafe signatures --

    if (check(buffer, [0x0, 0x0, 0x1, 0xba]) || check(buffer, [0x0, 0x0, 0x1, 0xb3])) {
        return { ext: "mpg", mime: "video/mpeg" };
    }

    if (check(buffer, [0x00, 0x01, 0x00, 0x00, 0x00])) {
        return { ext: "ttf", mime: "font/ttf" };
    }

    if (check(buffer, [0x00, 0x00, 0x01, 0x00])) {
        return { ext: "ico", mime: "image/x-icon" };
    }

    if (check(buffer, [0x00, 0x00, 0x02, 0x00])) {
        return { ext: "cur", mime: "image/x-icon" };
    }

    if (check(buffer, [0xfe, 0xff])) {
        // UTF-16-BOM-LE
        if (check(buffer.subarray(2), [0, 60, 0, 63, 0, 120, 0, 109, 0, 108])) {
            return { ext: "xml", mime: "application/xml" };
        }

        return undefined; // Some unknown text based format
    }

    if (check(buffer, [0xff, 0xfe])) {
        // UTF-16-BOM-BE
        if (check(buffer.subarray(2), [60, 0, 63, 0, 120, 0, 109, 0, 108, 0])) {
            return { ext: "xml", mime: "application/xml" };
        }

        if (
            check(
                buffer.subarray(2),
                [
                    0xff, 0x0e, 0x53, 0x00, 0x6b, 0x00, 0x65, 0x00, 0x74, 0x00, 0x63, 0x00, 0x68,
                    0x00, 0x55, 0x00, 0x70, 0x00, 0x20, 0x00, 0x4d, 0x00, 0x6f, 0x00, 0x64, 0x00,
                    0x65, 0x00, 0x6c, 0x00,
                ]
            )
        ) {
            return { ext: "skp", mime: "application/vnd.sketchup.skp" };
        }

        return undefined; // Some text based format
    }

    // Check MPEG 1 or 2 Layer 3 header, or 'layer 0' for ADTS (MPEG sync-word 0xFFE)
    if (buffer.length >= 2 && check(mask(buffer, [0xff, 0xe0]), [0xff, 0xe0])) {
        if ((buffer[1] & 0x16) === 0x10) {
            // Check for (ADTS) MPEG-2
            if ((buffer[1] & 0x08) === 0x08) {
                return { ext: "aac", mime: "audio/aac" };
            }

            // Must be (ADTS) MPEG-4
            return { ext: "aac", mime: "audio/aac" };
        }

        // MPEG 1 or 2 Layer 3 header
        // Check for MPEG layer 3
        if ((buffer[1] & 0x06) === 0x02) {
            return { ext: "mp3", mime: "audio/mpeg" };
        }

        // Check for MPEG layer 2
        if ((buffer[1] & 0x06) === 0x04) {
            return { ext: "mp2", mime: "audio/mpeg" };
        }

        // Check for MPEG layer 1
        if ((buffer[1] & 0x06) === 0x06) {
            return { ext: "mp1", mime: "audio/mpeg" };
        }
    }

    return undefined;
}

export async function clone_repository_blobs(
    repository: Repository,
    local: HashStorage,
    progress_cb: ((index: number, total: number, filename: string) => void) | undefined = undefined
) {
    const copyBlob = async (blob: Blob, index: number, array: Blob[]) => {
        try {
            const data = await repository.storage.readBuffer(blob.hash);
            await local.objects.writeObject(data, blob.mime);
            if (progress_cb !== undefined) progress_cb(index, array.length, blob.name);
        } catch (e) {}
    };

    // Clone the head commit
    const headCommitData = await repository.storage.readBuffer(repository.headCommit.hash);
    await local.objects.writeObject(headCommitData, JSON_MIME);

    // Copy all source nodes (directories and files)
    const all_nodes = await repository.listAllNodes("/");
    return Promise.all(all_nodes.map(copyBlob));
}

export async function checkout_working_tree(
    repository: Repository,
    destDir: string,
    progress_cb: ((index: number, total: number, filename: string) => void) | undefined = undefined
) {
    const copyBlob = async (blob: Blob, index: number, array: Blob[]) => {
        try {
            const data = await repository.storage.readBuffer(blob.hash);
            const destFilePath = path.join(destDir, removeLeadingSlashes(blob.name));
            syncfs.mkdirSync(path.dirname(destFilePath), { recursive: true });
            syncfs.writeFileSync(destFilePath, data);
            if (progress_cb !== undefined) progress_cb(index, array.length, blob.name);
        } catch (e) {}
    };

    // Copy all source FILES (only)
    const files = await repository.listAllFiles("/");
    return Promise.all(files.map(copyBlob));
}
