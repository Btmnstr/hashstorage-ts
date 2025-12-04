/**
 * Azure Blob Storage Operations Example
 *
 * This example shows how to implement the Operations interface for Azure Blob Storage.
 * This is a minimal implementation to get you started - you may need to add error handling,
 * retries, and other production features.
 *
 * Installation:
 *   npm install @azure/storage-blob
 *
 * Usage:
 *   import { AzureBlobOperations } from './examples/operations-azure';
 *   import { HashStorage } from 'hashstorage-ts';
 *
 *   const ops = new AzureBlobOperations(
 *     'https://myaccount.blob.core.windows.net',
 *     'myaccount',
 *     'mycontainer',
 *     'accountkey'
 *   );
 *   const storage = new HashStorage(ops);
 *
 * Environment variables (alternative to constructor args):
 *   AZURE_STORAGE_ACCOUNT_URL
 *   AZURE_STORAGE_ACCOUNT_NAME
 *   AZURE_STORAGE_CONTAINER_NAME
 *   AZURE_STORAGE_ACCOUNT_KEY
 */

import { Operations } from '../src/filesystem';

// Optional import - only available if @azure/storage-blob is installed
type BlobServiceClient = any;
type ContainerClient = any;
type StorageSharedKeyCredential = any;
type BlobHTTPHeaders = any;

export class AzureBlobOperations implements Operations {
    private containerClient: ContainerClient;

    constructor(
        accountURL: string,
        accountName: string,
        containerName: string,
        accountKey: string
    ) {
        // Dynamic import to avoid requiring @azure/storage-blob as a dependency
        try {
            const {
                BlobServiceClient,
                StorageSharedKeyCredential,
            } = require('@azure/storage-blob');

            const credential = new StorageSharedKeyCredential(accountName, accountKey);
            const blobServiceClient: BlobServiceClient = new BlobServiceClient(
                accountURL,
                credential
            );
            this.containerClient = blobServiceClient.getContainerClient(containerName);
        } catch (error) {
            throw new Error(
                'Azure Blob Storage requires @azure/storage-blob to be installed. ' +
                    'Install it with: npm install @azure/storage-blob'
            );
        }
    }

    /**
     * Create directory - no-op for Azure Blob Storage as it uses flat namespace
     */
    async mkdir(_dirPath: string): Promise<void> {
        // Azure Blob Storage uses a flat namespace, so mkdir is not needed
        return;
    }

    /**
     * List all files in a directory (recursively)
     *
     * Azure Blob Storage uses a flat namespace with prefixes to simulate directories.
     */
    async listFiles(dirPath: string): Promise<string[]> {
        // Remove leading slashes and ensure trailing slash for prefix
        const prefix = dirPath.replace(/^\/+/, '');
        const normalizedPrefix = prefix && !prefix.endsWith('/') ? prefix + '/' : prefix;

        const files: string[] = [];

        // List all blobs with the given prefix
        for await (const blob of this.containerClient.listBlobsFlat({ prefix: normalizedPrefix })) {
            // Return paths with leading slash to match filesystem conventions
            files.push('/' + blob.name);
        }

        return files;
    }

    /**
     * Read file contents into a Buffer
     *
     * Supports optional byte range reading (position and length)
     */
    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        const blobPath = filePath.replace(/^\/+/, '');
        const blobClient = this.containerClient.getBlobClient(blobPath);

        if (position !== undefined && length !== undefined) {
            // Read specific byte range
            const buffer = Buffer.alloc(length);
            await blobClient.downloadToBuffer(buffer, position, length);
            return buffer;
        }

        // Read entire file
        const downloadResponse = await blobClient.download(0);
        const chunks: Buffer[] = [];

        if (!downloadResponse.readableStreamBody) {
            throw new Error('No readable stream in download response');
        }

        // Consume the stream and collect chunks
        for await (const chunk of downloadResponse.readableStreamBody) {
            chunks.push(Buffer.from(chunk));
        }

        return Buffer.concat(chunks);
    }

    /**
     * Write file contents from a Buffer
     *
     * Sets appropriate HTTP headers including content-type and cache-control
     */
    async writeBuffer(filePath: string, data: Buffer, mimeType: string): Promise<void> {
        const blobPath = filePath.replace(/^\/+/, '');
        const blockBlobClient = this.containerClient.getBlockBlobClient(blobPath);

        const { BlobHTTPHeaders } = require('@azure/storage-blob');
        const headers: BlobHTTPHeaders = {
            blobContentType: mimeType,
            // Cache for 1 year - content-addressed storage means content never changes
            blobCacheControl: 'public,immutable,max-age=31536000',
        };

        await blockBlobClient.upload(data, data.length, {
            blobHTTPHeaders: headers,
        });
    }

    /**
     * Generate a URL for accessing the file
     *
     * Returns the direct blob URL. For CDN support, you could modify this
     * to return a CDN URL by replacing the domain.
     */
    async composeAccessURL(objectPath: string): Promise<string> {
        const blobPath = objectPath.replace(/^\/+/, '');
        const blobClient = this.containerClient.getBlobClient(blobPath);

        // Return the direct blob URL
        return blobClient.url;
    }
}

/**
 * Example usage
 */
async function example() {
    // Configuration from environment variables
    const accountURL = process.env.AZURE_STORAGE_ACCOUNT_URL || '';
    const accountName = process.env.AZURE_STORAGE_ACCOUNT_NAME || '';
    const containerName = process.env.AZURE_STORAGE_CONTAINER_NAME || '';
    const accountKey = process.env.AZURE_STORAGE_ACCOUNT_KEY || '';

    if (!accountURL || !accountName || !containerName || !accountKey) {
        console.log('Please set environment variables:');
        console.log('  AZURE_STORAGE_ACCOUNT_URL');
        console.log('  AZURE_STORAGE_ACCOUNT_NAME');
        console.log('  AZURE_STORAGE_CONTAINER_NAME');
        console.log('  AZURE_STORAGE_ACCOUNT_KEY');
        return;
    }

    const ops = new AzureBlobOperations(accountURL, accountName, containerName, accountKey);

    // Use with HashStorage
    const { HashStorage } = require('../src/index');
    const storage = new HashStorage(ops);

    const repo = await storage.findOrCreateRepository('my-repo');
    await repo.addFile('/test.txt', Buffer.from('Hello Azure!'), 'text/plain');
    const updated = await repo.commit('user@example.com', 'Test commit');
    await storage.pushRepository(updated);

    console.log('Successfully stored to Azure Blob Storage!');
}

// Run example if executed directly
if (require.main === module) {
    example().catch(console.error);
}
