/**
 * Google Cloud Storage Operations Example
 *
 * This example shows how to implement the Operations interface for Google Cloud Storage.
 * This is a minimal implementation to get you started - you may need to add error handling,
 * retries, and other production features.
 *
 * Installation:
 *   npm install @google-cloud/storage
 *
 * Authentication:
 *   Set GOOGLE_APPLICATION_CREDENTIALS environment variable to point to your service account key file:
 *     export GOOGLE_APPLICATION_CREDENTIALS="/path/to/service-account-key.json"
 *
 *   Or pass credentials directly to the Storage constructor (see code below)
 *
 * Usage:
 *   import { GoogleCloudStorageOperations } from './examples/operations-gcs';
 *   import { HashStorage } from 'hashstorage-ts';
 *
 *   const ops = new GoogleCloudStorageOperations('my-bucket-name');
 *   const storage = new HashStorage(ops);
 *
 * Environment variables:
 *   GCS_BUCKET_NAME - The GCS bucket name
 *   GOOGLE_APPLICATION_CREDENTIALS - Path to service account key file (standard GCP auth)
 */

import { Operations } from '../src/filesystem';

// Optional import - only available if @google-cloud/storage is installed
type Storage = any;
type Bucket = any;
type File = any;

export class GoogleCloudStorageOperations implements Operations {
    private storage: Storage;
    private bucket: Bucket;

    constructor(bucketName: string, options?: any) {
        try {
            const { Storage } = require('@google-cloud/storage');

            // Initialize the Storage client
            // If options are provided, use them; otherwise rely on GOOGLE_APPLICATION_CREDENTIALS
            this.storage = new Storage(options);
            this.bucket = this.storage.bucket(bucketName);
        } catch (error) {
            throw new Error(
                'Google Cloud Storage requires @google-cloud/storage to be installed. ' +
                    'Install it with: npm install @google-cloud/storage'
            );
        }
    }

    /**
     * Create directory - no-op for GCS as it uses flat namespace
     */
    async mkdir(_dirPath: string): Promise<void> {
        // GCS uses a flat namespace, so mkdir is not needed
        return;
    }

    /**
     * List all files in a directory (recursively)
     *
     * GCS uses a flat namespace with prefixes to simulate directories.
     */
    async listFiles(dirPath: string): Promise<string[]> {
        // Remove leading slashes and ensure trailing slash for prefix
        const prefix = dirPath.replace(/^\/+/, '');
        const normalizedPrefix = prefix && !prefix.endsWith('/') ? prefix + '/' : prefix;

        const options = normalizedPrefix ? { prefix: normalizedPrefix } : {};
        const [files] = await this.bucket.getFiles(options);

        // Return paths with leading slash to match filesystem conventions
        return files.map((file: File) => '/' + file.name);
    }

    /**
     * Read file contents into a Buffer
     *
     * Supports optional byte range reading (position and length)
     */
    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        const gcsPath = filePath.replace(/^\/+/, '');
        const file = this.bucket.file(gcsPath);

        if (position !== undefined && length !== undefined) {
            // Read specific byte range
            const end = position + length - 1;
            const [buffer] = await file.download({
                start: position,
                end: end,
            });
            return buffer;
        }

        // Read entire file
        const [buffer] = await file.download();
        return buffer;
    }

    /**
     * Write file contents from a Buffer
     *
     * Sets appropriate metadata including content-type and cache-control
     */
    async writeBuffer(filePath: string, data: Buffer, mimeType: string): Promise<void> {
        const gcsPath = filePath.replace(/^\/+/, '');
        const file = this.bucket.file(gcsPath);

        // Save the buffer with metadata
        await file.save(data, {
            metadata: {
                contentType: mimeType,
                // Cache for 1 year - content-addressed storage means content never changes
                cacheControl: 'public,immutable,max-age=31536000',
            },
            // Ensure we're writing the data, not appending
            resumable: false,
        });
    }

    /**
     * Generate a URL for accessing the file
     *
     * Returns a public URL if the bucket/file is public, or generates a signed URL
     * that expires after a specified time.
     *
     * For production use, you may want to:
     * - Use publicUrl() if your bucket is configured for public access
     * - Use getSignedUrl() for private buckets (requires additional setup)
     * - Use a CDN in front of GCS and return the CDN URL
     */
    async composeAccessURL(objectPath: string): Promise<string> {
        const gcsPath = objectPath.replace(/^\/+/, '');
        const file = this.bucket.file(gcsPath);

        // Option 1: Return public URL (works if bucket is public)
        return file.publicUrl();

        // Option 2: Generate a signed URL (uncomment if needed)
        // The URL will be valid for 1 hour
        /*
        const [signedUrl] = await file.getSignedUrl({
            version: 'v4',
            action: 'read',
            expires: Date.now() + 60 * 60 * 1000, // 1 hour
        });
        return signedUrl;
        */
    }
}

/**
 * Example usage
 */
async function example() {
    const bucketName = process.env.GCS_BUCKET_NAME || '';

    if (!bucketName) {
        console.log('Please set environment variables:');
        console.log('  GCS_BUCKET_NAME - Your GCS bucket name');
        console.log('  GOOGLE_APPLICATION_CREDENTIALS - Path to service account key file');
        return;
    }

    const ops = new GoogleCloudStorageOperations(bucketName);

    // Use with HashStorage
    const { HashStorage } = require('../src/index');
    const storage = new HashStorage(ops);

    const repo = await storage.findOrCreateRepository('my-repo');
    await repo.addFile('/test.txt', Buffer.from('Hello GCS!'), 'text/plain');
    const updated = await repo.commit('user@example.com', 'Test commit');
    await storage.pushRepository(updated);

    console.log('Successfully stored to Google Cloud Storage!');

    // List files
    const files = await ops.listFiles('/');
    console.log('Files in GCS:', files);
}

// Run example if executed directly
if (require.main === module) {
    example().catch(console.error);
}
