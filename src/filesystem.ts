
// Shared
import * as path from "path";
// Local filesystem
import * as fs from "fs/promises";
import { distinct, removeLeadingSlashes } from "./utils/path";
import { JSON_MIME } from "./types";
import { glob } from "glob";
// Cloud/Azure
// Optional dependency - only required for CloudFSOperations
// import {
//     BlobServiceClient,
//     ContainerClient,
//     StorageSharedKeyCredential,
//     BlobHTTPHeaders,
// } from "@azure/storage-blob";

/*
 * FILE SYSTEM INTERFACE
 * with two implementations
 *
 *  - local filesystem (e.g. files somewhere in `/tmp/` or whereever)
 *  - Azure cloud "blob storage"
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
     * Given an objectPath (i.e. dir+fileName of a file named by
     * its hash), return a URL for accessing the * corresponding content.
     */
    composeAccessURL(objectPath: string): Promise<string>;
}

/**
 * Implement the file system Operations for a local in-memory filesystem (no persistance).
 * Typically used for unittesting.
 *
 * NOTE: All files are kept in memory; don't add large files!
 * NOTE: Files are not stored to disk!
 */
export class MemoryFSOperations implements Operations {
    _files = new Map<string, { name: string; mime: string; data: Buffer }>();

    async mkdir(_dirPath: string) {}

    async listFiles(dirPath: string) {
        return [...this._files.keys()].filter(name => name.startsWith(dirPath));
    }

    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        const file = this._files.get(filePath);
        if (file === undefined) throw "No such file";
        if (position !== undefined && length !== undefined) {
            return file.data.subarray(position, position + length);
        }
        return file.data;
    }

    async writeBuffer(filePath: string, data: Buffer, mimeType: string) {
        this._files.set(filePath, { name: filePath, mime: mimeType, data: data });
    }

    async composeAccessURL(objectPath: string): Promise<string> {
        // NOTE: '/assets' here is not the directory but the URL
        // end-point!
        return ["", "assets", removeLeadingSlashes(objectPath)].join("/");
    }
}

/**
 * Implement the file system Operations for a local filesystem (rely
 * on 'fs').
 */
export class JsonInMemoryFSOperations extends MemoryFSOperations {
    async writeBuffer(filePath: string, data: Buffer, mimeType: string) {
        // Only keep track of the Json data, mainly the directories
        if (mimeType !== JSON_MIME) data = Buffer.alloc(1); // Replace the file with close to nothing
        this._files.set(filePath, { name: filePath, mime: mimeType, data: data });
    }
}

/**
 * Implement the file system Operations for a local filesystem (rely
 * on 'fs', operating on local files only).
 */
export class LocalFSOperations implements Operations {
    constructor(private assetsRootDir: string) {}

    async mkdir(dirPath: string): Promise<void> {
        const localFilePath = path.join(this.assetsRootDir, dirPath);
        await fs.mkdir(localFilePath, {
            recursive: true,
        });
    }

    async listFiles(dirPath: string): Promise<string[]> {
        return (await glob(path.join(this.assetsRootDir, dirPath, "**", "*"), { nodir: true })).map(
            (filename: string) => filename.slice(this.assetsRootDir.length)
        );
    }

    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        const localFilePath = path.join(this.assetsRootDir, filePath);
        if (position !== undefined && length !== undefined) {
            const buffer = Buffer.alloc(length);
            const handle = await fs.open(localFilePath, "r");
            const read = await handle.read(buffer, 0, length, position);
            await handle.close();
            if (read.bytesRead != length) return Promise.reject("Failed to read");
            return Promise.resolve(buffer);
        }
        return fs.readFile(localFilePath);
    }

    async writeBuffer(filePath: string, data: Buffer, _mimeType: string): Promise<void> {
        return fs.writeFile(this.localFilePath(filePath), data);
    }

    localFilePath(filePath: string): string {
        return path.join(this.assetsRootDir, filePath);
    }

    async composeAccessURL(objectPath: string): Promise<string> {
        // NOTE: '/assets' here is not the directory but the URL
        // end-point!
        return ["", "assets", removeLeadingSlashes(objectPath)].join("/");
    }
}

// CloudFSOperations requires @azure/storage-blob as optional peer dependency
// Uncomment and install @azure/storage-blob to use cloud storage:
//
// export class CloudFSOperations implements Operations {
//     containerClient: ContainerClient;
//     cdnURL: string;
//     private assetsRootDir: string = "/";
//     private validCdnUrl = new Map<string, boolean>();
//
//     constructor(
//         accountURL: string,
//         account: string,
//         container: string,
//         accountKey: string,
//         cdnURL: string
//     ) {
//         const blobServiceClient = new BlobServiceClient(
//             accountURL,
//             new StorageSharedKeyCredential(account, accountKey)
//         );
//         this.cdnURL = cdnURL;
//         this.containerClient = blobServiceClient.getContainerClient(container);
//     }
//
//     async mkdir(_dirPath: string): Promise<void> {
//         return;
//     }
//
//     async listFiles(dirPath: string): Promise<string[]> {
//         const prefix = ensureDirname(removeLeadingSlashes(dirPath));
//         const blobs = this.containerClient.listBlobsFlat({ prefix });
//         const files: string[] = [];
//         for await (let blob of blobs) {
//             files.push(this.assetsRootDir + blob.name);
//         }
//         return files;
//     }
//
//     async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
//         const blobClient = this.containerClient.getBlobClient(
//             `${this.assetsRootDir}${removeLeadingSlashes(filePath)}`
//         );
//         if (position !== undefined && length !== undefined) {
//             let buffer = Buffer.alloc(length);
//             return blobClient.downloadToBuffer(buffer, position, length);
//         }
//         return blobClient.downloadToBuffer();
//     }
//
//     async writeBuffer(filePath: string, data: Buffer, mimeType: string): Promise<void> {
//         const blockBlobClient = this.containerClient.getBlockBlobClient(
//             `${this.assetsRootDir}${removeLeadingSlashes(filePath)}`
//         );
//         const headers: BlobHTTPHeaders = {
//             blobContentType: mimeType,
//             blobCacheControl: "public,immutable,max-age=31536000", // 1 year
//         };
//
//         // If the file doesn't already exist, upload it once
//         await blockBlobClient.upload(data, data.length, {
//             blobHTTPHeaders: headers,
//         });
//     }
//
//     async composeAccessURL(objectPath: string): Promise<string> {
//         // TODO: Maybe actually use the azure api for the correct URL?
//         const objectUrl = `${this.containerClient.url}/${removeLeadingSlashes(objectPath)}`;
//         if (this.cdnURL === undefined)
//             return objectUrl;
//
//         const cdnURL = `${this.cdnURL}/${removeLeadingSlashes(objectPath)}`
//         if (this.validCdnUrl.has(objectPath)) {
//             if(this.validCdnUrl.get(objectPath))
//                 return cdnURL;
//             return objectUrl;
//         }
//
//         try {
//             await fetch(cdnURL, { headers: { range: 'bytes=0-100'} });
//             console.log(cdnURL + " exists");
//             this.validCdnUrl.set(objectPath, true);
//             return cdnURL;
//         }
//         catch (_e) {
//             this.validCdnUrl.set(objectPath, false);
//         }
//         return objectUrl;
//     }
// }

// Stub class for CloudFSOperations when Azure SDK is not available
export class CloudFSOperations implements Operations {
    constructor(..._args: any[]) {
        throw new Error("CloudFSOperations requires @azure/storage-blob. Install it with: npm install @azure/storage-blob");
    }
    async mkdir(_dirPath: string): Promise<void> { throw new Error("Not implemented"); }
    async listFiles(_dirPath: string): Promise<string[]> { throw new Error("Not implemented"); }
    async readBuffer(_filePath: string, _position?: number, _length?: number): Promise<Buffer> { throw new Error("Not implemented"); }
    async writeBuffer(_filePath: string, _data: Buffer, _mimeType: string): Promise<void> { throw new Error("Not implemented"); }
    async composeAccessURL(_objectPath: string): Promise<string> { throw new Error("Not implemented"); }
}

export class LocalWithROBackingFSOperations implements Operations {
    constructor(
        private localOps: Operations,
        private readOnlyOps: Operations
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
        } catch (e) {}
        return this.readOnlyOps.readBuffer(filePath, position, length);
    }

    async writeBuffer(filePath: string, data: Buffer, mimeType: string): Promise<void> {
        return this.localOps.writeBuffer(filePath, data, mimeType);
    }

    async composeAccessURL(objectPath: string): Promise<string> {
        try {
            // If the file exists locally, return the local URL
            await this.readOnlyOps.readBuffer(objectPath, 0, 1);
            return this.readOnlyOps.composeAccessURL(objectPath);
        } catch (e) {}
        // Otherwise return the read-only URL
        return this.localOps.composeAccessURL(objectPath);
    }
}
