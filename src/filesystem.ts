// Shared
import * as path from 'path';
// Local filesystem
import * as fs from 'fs/promises';
import { removeLeadingSlashes } from './utils/path';
import { distinct } from './utils/array';
import { JSON_MIME } from './types';
import { glob } from 'glob';
import { NotFoundError, StorageError } from './errors';

/*
 * FILE SYSTEM INTERFACE
 */

export interface Operations {
    /**
     * Make a directory. Leave empty if not required, e.g. for flat
     * file systems such as cloud storage containers.
     */
    mkdir(dirPath: string): Promise<void>;

    /**
     * Recursively list files (not dirs) matching the given path.
     *
     * File and path names do *not* include the leading 'dirPath' path.
     */
    listFiles(dirPath: string): Promise<string[]>;

    /**
     * Read the contents of a file (specified by 'filePath'), return
     * data as a Buffer.
     */
    readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer>;

    /**
     * Write the contents of a file.
     */
    writeBuffer(filePath: string, data: Buffer, mimeType: string): Promise<void>;

    /**
     * Given an objectPath (i.e. dir + fileName of a file named by
     * its hash), return a URL for accessing the content.
     */
    composeAccessURL(objectPath: string): Promise<string>;
}

/*
 * CLOUD STORAGE OPERATIONS
 *
 * For cloud storage implementations (Azure, GCS, AWS S3, Cloudflare R2, Backblaze B2),
 * see the example implementations in the examples/ directory:
 *
 *   - examples/operations-azure.ts for Azure Blob Storage
 *   - examples/operations-gcs.ts for Google Cloud Storage
 *   - examples/operations-s3.ts for AWS S3, Cloudflare R2, or Backblaze B2
 *
 * These examples show how to implement the Operations interface for each provider.
 * Copy and adapt them to your needs, or use them as-is.
 *
 * See the README for installation instructions and usage examples.
 */

/**
 * In-memory file-system
 *
 * Implements the file system Operations for a local in-memory filesystem (no persistance).
 * Typically used for unittesting and development.
 *
 * NOTE: All files are kept in memory; don't add large files!
 * NOTE: Files are not stored to disk and will be lost!
 */
export class MemoryFSOperations implements Operations {
    readonly _files = new Map<string, { name: string; mime: string; data: Buffer }>();

    constructor(private readonly urlPrefix: string = 'assets') {}

    async mkdir(_dirPath: string) {}

    async listFiles(dirPath: string) {
        return [...this._files.keys()].filter((name) => name.startsWith(dirPath));
    }

    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        const file = this._files.get(filePath);
        if (file === undefined)
            throw new NotFoundError(`File not found: ${filePath}`, { filePath });
        if (position !== undefined && length !== undefined) {
            return file.data.subarray(position, position + length);
        }
        return file.data;
    }

    async writeBuffer(filePath: string, data: Buffer, mimeType: string) {
        this._files.set(filePath, { name: filePath, mime: mimeType, data: data });
    }

    async composeAccessURL(objectPath: string): Promise<string> {
        return [this.urlPrefix, removeLeadingSlashes(objectPath)].join('/');
    }
}

/**
 * Local, host-based filesystem.
 *
 * Implements the file system Operations for a local filesystem (rely
 * on the Node 'fs' module).
 */
export class LocalFSOperations implements Operations {
    private readonly urlPrefix: string;

    constructor(
        private readonly hostLocalRootDir: string,
        urlPrefix?: string
    ) {
        // Default to file:// URL pointing to the local storage directory
        this.urlPrefix = urlPrefix ?? `file://${path.resolve(hostLocalRootDir)}`;
    }

    async mkdir(dirPath: string): Promise<void> {
        const localFilePath = path.join(this.hostLocalRootDir, dirPath);
        await fs.mkdir(localFilePath, {
            recursive: true,
        });
    }

    async listFiles(dirPath: string): Promise<string[]> {
        return (
            await glob(path.join(this.hostLocalRootDir, dirPath, '**', '*'), { nodir: true })
        ).map((filename: string) => filename.slice(this.hostLocalRootDir.length));
    }

    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        const localFilePath = path.join(this.hostLocalRootDir, filePath);
        if (position !== undefined && length !== undefined) {
            const buffer = Buffer.alloc(length);
            const handle = await fs.open(localFilePath, 'r');
            const read = await handle.read(buffer, 0, length, position);
            await handle.close();
            if (read.bytesRead != length) {
                throw new StorageError(
                    `Partial read: expected ${length} bytes, got ${read.bytesRead}`,
                    { filePath: localFilePath, expected: length, actual: read.bytesRead }
                );
            }
            return buffer;
        }
        return fs.readFile(localFilePath);
    }

    async writeBuffer(filePath: string, data: Buffer, _mimeType: string): Promise<void> {
        return fs.writeFile(this.localFilePath(filePath), data);
    }

    localFilePath(filePath: string): string {
        return path.join(this.hostLocalRootDir, filePath);
    }

    async composeAccessURL(objectPath: string): Promise<string> {
        return [this.urlPrefix, removeLeadingSlashes(objectPath)].join('/');
    }
}

/**
 * DEV- AND TESTING: read files from cloud, save modifications locally
 *
 * This is mainly for testing and development: use a cloud-based
 *  storage as a READONLY background system, while saving modifications
 * to a local (or in-memory) one. This allows testing with real data from
 * the cloud without risking modifications.
 */
export class LocalWithROBackingFSOperations implements Operations {
    constructor(
        private readonly localOps: Operations,
        private readonly readOnlyOps: Operations
    ) {}

    async mkdir(dirPath: string): Promise<void> {
        return this.localOps.mkdir(dirPath);
    }

    async listFiles(dirPath: string): Promise<string[]> {
        const localFiles = await this.localOps.listFiles(dirPath);
        const cloudFiles = await this.readOnlyOps.listFiles(dirPath);
        return distinct([...localFiles, ...cloudFiles]);
    }

    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        try {
            return await this.localOps.readBuffer(filePath, position, length);
        } catch (e) {
            // File not in local storage, trying read-only backend
        }
        return this.readOnlyOps.readBuffer(filePath, position, length);
    }

    async writeBuffer(filePath: string, data: Buffer, mimeType: string): Promise<void> {
        return this.localOps.writeBuffer(filePath, data, mimeType);
    }

    async composeAccessURL(objectPath: string): Promise<string> {
        try {
            // If the file exists in read-only storage, return that URL
            await this.readOnlyOps.readBuffer(objectPath, 0, 1);
            return this.readOnlyOps.composeAccessURL(objectPath);
        } catch (e) {
            // File not in read-only storage, using local URL
        }
        // Otherwise return the local URL
        return this.localOps.composeAccessURL(objectPath);
    }
}

/**
 * DEV- AND TESTING: In-memory filesystem for the JSON files only.
 *
 * Only saves the structure/JSON files (directories, commits, etc)
 */
export class JsonInMemoryFSOperations extends MemoryFSOperations {
    async writeBuffer(filePath: string, data: Buffer, mimeType: string) {
        // Only keep track of the Json data, mainly the directories
        if (mimeType !== JSON_MIME) data = Buffer.alloc(1); // Replace the file with close to nothing
        this._files.set(filePath, { name: filePath, mime: mimeType, data: data });
    }
}
