import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LexigraphConfig } from './config.js';

export interface StorageAdapter {
  put(key: string, data: Uint8Array, contentType?: string): Promise<void>;
  remove(key: string): Promise<void>;
}

class LocalStorage implements StorageAdapter {
  constructor(private readonly root: string) {}

  async put(key: string, data: Uint8Array): Promise<void> {
    const target = join(this.root, key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }

  async remove(key: string): Promise<void> {
    await rm(join(this.root, key), { force: true });
  }
}

class S3Storage implements StorageAdapter {
  private client: any;

  constructor(private readonly config: NonNullable<LexigraphConfig['s3']>) {}

  private async getClient() {
    if (this.client) return this.client;
    const { S3Client } = await import('@aws-sdk/client-s3');
    this.client = new S3Client({
      region: this.config.region,
      endpoint: this.config.endpoint || undefined,
      forcePathStyle: Boolean(this.config.endpoint),
      credentials: {
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
      },
    });
    return this.client;
  }

  async put(key: string, data: Uint8Array, contentType = 'application/octet-stream'): Promise<void> {
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.getClient();
    await client.send(new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: `${this.config.prefix}/${key}`.replace(/\/+/g, '/'),
      Body: data,
      ContentType: contentType,
    }));
  }

  async remove(key: string): Promise<void> {
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.getClient();
    await client.send(new DeleteObjectCommand({
      Bucket: this.config.bucket,
      Key: `${this.config.prefix}/${key}`.replace(/\/+/g, '/'),
    }));
  }
}

export function createStorage(config: LexigraphConfig): StorageAdapter {
  if (config.s3) return new S3Storage(config.s3);
  return new LocalStorage(join(config.dataDir, 'objects'));
}
