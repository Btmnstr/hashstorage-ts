/**
 * AWS S3 and S3-Compatible Storage Operations Example
 *
 * This example shows how to implement the Operations interface for:
 * - AWS S3
 * - Cloudflare R2 (S3-compatible)
 * - Backblaze B2 (S3-compatible)
 * - Any other S3-compatible storage
 *
 * This is a minimal implementation to get you started - you may need to add error handling,
 * retries, and other production features.
 *
 * Installation:
 *   npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
 *
 * Usage for AWS S3:
 *   import { S3Operations } from './examples/operations-s3';
 *
 *   const ops = new S3Operations({
 *     region: 'us-east-1',
 *     bucket: 'my-bucket',
 *     credentials: {
 *       accessKeyId: 'YOUR_ACCESS_KEY',
 *       secretAccessKey: 'YOUR_SECRET_KEY',
 *     }
 *   });
 *
 * Usage for Cloudflare R2:
 *   const ops = new S3Operations({
 *     region: 'auto',
 *     bucket: 'my-bucket',
 *     endpoint: 'https://ACCOUNT_ID.r2.cloudflarestorage.com',
 *     credentials: {
 *       accessKeyId: 'YOUR_R2_ACCESS_KEY_ID',
 *       secretAccessKey: 'YOUR_R2_SECRET_ACCESS_KEY',
 *     }
 *   });
 *
 * Usage for Backblaze B2:
 *   const ops = new S3Operations({
 *     region: 'us-west-000',
 *     bucket: 'my-bucket',
 *     endpoint: 'https://s3.us-west-000.backblazeb2.com',
 *     credentials: {
 *       accessKeyId: 'YOUR_B2_KEY_ID',
 *       secretAccessKey: 'YOUR_B2_APPLICATION_KEY',
 *     }
 *   });
 *
 * Environment variables:
 *   AWS_REGION or S3_REGION
 *   S3_BUCKET
 *   S3_ENDPOINT (optional, for S3-compatible services)
 *   AWS_ACCESS_KEY_ID or S3_ACCESS_KEY_ID
 *   AWS_SECRET_ACCESS_KEY or S3_SECRET_ACCESS_KEY
 */

import { Operations } from '../src/filesystem';

// Optional imports - only available if @aws-sdk/client-s3 is installed
type S3Client = any;
type PutObjectCommand = any;
type GetObjectCommand = any;
type ListObjectsV2Command = any;

interface S3Config {
    region: string;
    bucket: string;
    endpoint?: string;
    credentials: {
        accessKeyId: string;
        secretAccessKey: string;
    };
    forcePathStyle?: boolean;
}

export class S3Operations implements Operations {
    private client: S3Client;
    private bucket: string;

    constructor(config: S3Config) {
        try {
            const { S3Client } = require('@aws-sdk/client-s3');

            this.bucket = config.bucket;

            const clientConfig: any = {
                region: config.region,
                credentials: config.credentials,
            };

            // For S3-compatible services, set custom endpoint
            if (config.endpoint) {
                clientConfig.endpoint = config.endpoint;
                // Force path-style for compatibility (bucket.domain vs domain/bucket)
                clientConfig.forcePathStyle = config.forcePathStyle ?? true;
            }

            this.client = new S3Client(clientConfig);
        } catch (error) {
            throw new Error(
                'S3 Operations requires @aws-sdk/client-s3 to be installed. ' +
                    'Install it with: npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner'
            );
        }
    }

    /**
     * Create directory - no-op for S3 as it uses flat namespace
     */
    async mkdir(_dirPath: string): Promise<void> {
        // S3 uses a flat namespace, so mkdir is not needed
        return;
    }

    /**
     * List all files in a directory (recursively)
     *
     * S3 uses a flat namespace with prefixes to simulate directories.
     */
    async listFiles(dirPath: string): Promise<string[]> {
        const { ListObjectsV2Command, paginateListObjectsV2 } = require('@aws-sdk/client-s3');

        // Remove leading slashes for S3 prefix
        const prefix = dirPath.replace(/^\/+/, '');
        const normalizedPrefix = prefix && !prefix.endsWith('/') ? prefix + '/' : prefix;

        const files: string[] = [];

        // Use pagination to handle large lists
        const paginator = paginateListObjectsV2(
            { client: this.client },
            {
                Bucket: this.bucket,
                Prefix: normalizedPrefix || undefined,
            }
        );

        for await (const page of paginator) {
            if (page.Contents) {
                for (const object of page.Contents) {
                    if (object.Key) {
                        // Return paths with leading slash to match filesystem conventions
                        files.push('/' + object.Key);
                    }
                }
            }
        }

        return files;
    }

    /**
     * Read file contents into a Buffer
     *
     * Supports optional byte range reading (position and length)
     */
    async readBuffer(filePath: string, position?: number, length?: number): Promise<Buffer> {
        const { GetObjectCommand } = require('@aws-sdk/client-s3');

        const s3Path = filePath.replace(/^\/+/, '');

        const command: any = {
            Bucket: this.bucket,
            Key: s3Path,
        };

        // Add Range header for partial reads
        if (position !== undefined && length !== undefined) {
            const end = position + length - 1;
            command.Range = `bytes=${position}-${end}`;
        }

        const response = await this.client.send(new GetObjectCommand(command));

        // Convert the stream to a Buffer
        if (!response.Body) {
            throw new Error('No body in S3 response');
        }

        // In SDK v3, Body is a stream that needs to be converted
        const buffer = await response.Body.transformToByteArray();
        return Buffer.from(buffer);
    }

    /**
     * Write file contents from a Buffer
     *
     * Sets appropriate metadata including content-type and cache-control
     */
    async writeBuffer(filePath: string, data: Buffer, mimeType: string): Promise<void> {
        const { PutObjectCommand } = require('@aws-sdk/client-s3');

        const s3Path = filePath.replace(/^\/+/, '');

        const command = new PutObjectCommand({
            Bucket: this.bucket,
            Key: s3Path,
            Body: data,
            ContentType: mimeType,
            // Cache for 1 year - content-addressed storage means content never changes
            CacheControl: 'public,immutable,max-age=31536000',
        });

        await this.client.send(command);
    }

    /**
     * Generate a URL for accessing the file
     *
     * Generates a presigned URL that expires after 1 hour.
     * For public buckets, you could return a direct URL instead.
     */
    async composeAccessURL(objectPath: string): Promise<string> {
        const { GetObjectCommand } = require('@aws-sdk/client-s3');
        const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

        const s3Path = objectPath.replace(/^\/+/, '');

        const command = new GetObjectCommand({
            Bucket: this.bucket,
            Key: s3Path,
        });

        // Generate presigned URL valid for 1 hour
        const signedUrl = await getSignedUrl(this.client, command, {
            expiresIn: 3600,
        });

        return signedUrl;
    }
}

/**
 * Example usage for AWS S3
 */
async function exampleAWS() {
    const ops = new S3Operations({
        region: process.env.AWS_REGION || process.env.S3_REGION || 'us-east-1',
        bucket: process.env.S3_BUCKET || '',
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || '',
            secretAccessKey:
                process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || '',
        },
    });

    const { HashStorage } = require('../src/index');
    const storage = new HashStorage(ops);

    const repo = await storage.findOrCreateRepository('my-repo');
    await repo.addFile('/test.txt', Buffer.from('Hello S3!'), 'text/plain');
    const updated = await repo.commit('user@example.com', 'Test commit');
    await storage.pushRepository(updated);

    console.log('Successfully stored to AWS S3!');
}

/**
 * Example usage for Cloudflare R2
 */
async function exampleCloudflareR2() {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';

    const ops = new S3Operations({
        region: 'auto',
        bucket: process.env.R2_BUCKET || '',
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        credentials: {
            accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
            secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
        },
    });

    const { HashStorage } = require('../src/index');
    const storage = new HashStorage(ops);

    const repo = await storage.findOrCreateRepository('my-repo');
    await repo.addFile('/test.txt', Buffer.from('Hello R2!'), 'text/plain');
    const updated = await repo.commit('user@example.com', 'Test commit');
    await storage.pushRepository(updated);

    console.log('Successfully stored to Cloudflare R2!');
}

/**
 * Example usage for Backblaze B2
 */
async function exampleBackblazeB2() {
    const ops = new S3Operations({
        region: process.env.B2_REGION || 'us-west-000',
        bucket: process.env.B2_BUCKET || '',
        endpoint: process.env.B2_ENDPOINT || 'https://s3.us-west-000.backblazeb2.com',
        credentials: {
            accessKeyId: process.env.B2_KEY_ID || '',
            secretAccessKey: process.env.B2_APPLICATION_KEY || '',
        },
    });

    const { HashStorage } = require('../src/index');
    const storage = new HashStorage(ops);

    const repo = await storage.findOrCreateRepository('my-repo');
    await repo.addFile('/test.txt', Buffer.from('Hello B2!'), 'text/plain');
    const updated = await repo.commit('user@example.com', 'Test commit');
    await storage.pushRepository(updated);

    console.log('Successfully stored to Backblaze B2!');
}

// Run example if executed directly
if (require.main === module) {
    // Determine which example to run based on environment
    if (process.env.CLOUDFLARE_ACCOUNT_ID) {
        exampleCloudflareR2().catch(console.error);
    } else if (process.env.B2_ENDPOINT || process.env.B2_KEY_ID) {
        exampleBackblazeB2().catch(console.error);
    } else {
        exampleAWS().catch(console.error);
    }
}
