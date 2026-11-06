import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import type { Readable } from 'stream';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  type ServerSideEncryption,
} from '@aws-sdk/client-s3';
import { env } from '../config/env';
import { timedCall } from './log/outbound';

/**
 * Spec §16 Module 12 (v1.4) rule 3/4, research R4 — a small storage port so the file backend can
 * move from local disk to an S3-compatible service later without touching the service layer.
 */
export interface FileStorage {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /**
   * C1-11: with `organizationId` the key must lie under that organisation's own prefixes (`<org>/`, `images/<org>/`, `exports/<org>/`);
   * any other key answers `null`, as a missing file would - a record that somehow held another clinic's key opens nothing of theirs.
   */
  open(key: string, options?: { organizationId?: string }): Promise<{ stream: Readable; size: number } | null>;
  remove(key: string): Promise<void>;
  /** 026 (FR-017): the storage half of `GET /health/ready` — never throws, resolves `false` on any failure. */
  ready(): Promise<boolean>;
  /** 034 (research R1): stores a file from local disk by streaming it (export archives can be gigabytes). */
  putFile?(key: string, filePath: string, contentType: string): Promise<void>;
  /** D2 (the orphan-file sweep): every stored file with its size and last-modified time. Optional - a test fake need not list. */
  list?(): AsyncIterable<{ key: string; size: number; modified: Date }>;
}

/**
 * 034: stores a local file under `key` — streamed when the driver can, otherwise read into memory (test fakes).
 */
export async function putFileInto(target: FileStorage, key: string, filePath: string, contentType: string): Promise<void> {
  if (target.putFile) return target.putFile(key, filePath, contentType);
  return target.put(key, await fs.promises.readFile(filePath), contentType);
}

/** C1-11: whether a storage key lies under this organisation's own prefixes. */
export const keyBelongsTo = (key: string, organizationId: string): boolean =>
  !!organizationId && !key.includes('..') && [`${organizationId}/`, `images/${organizationId}/`, `exports/${organizationId}/`].some((prefix) => key.startsWith(prefix));

/** 034 (§25 L1): where a whole-clinic export archive is stored. */
export const exportKey = (organizationId: string, exportId: string): string => `exports/${organizationId}/${exportId}.tar.gz`;

export function documentKey(params: {
  organizationId: string;
  patientId: string;
  documentId: string;
  ext: string;
  date?: Date;
}): string {
  const date = params.date ?? new Date();
  const year = date.getUTCFullYear();
  return `${params.organizationId}/${params.patientId}/${year}/${params.documentId}${params.ext}`;
}

export class LocalFileStorage implements FileStorage {
  constructor(private readonly root: string) {}

  async *list(): AsyncIterable<{ key: string; size: number; modified: Date }> {
    const walk = async function* (dir: string, prefix: string): AsyncIterable<{ key: string; size: number; modified: Date }> {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(full, `${prefix}${entry.name}/`);
        else if (entry.isFile()) {
          const stat = await fs.promises.stat(full);
          yield { key: `${prefix}${entry.name}`, size: stat.size, modified: stat.mtime };
        }
      }
    };
    yield* walk(this.root, '');
  }

  private resolve(key: string): string {
    const resolved = path.resolve(this.root, key);
    const rootWithSep = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (resolved !== this.root && !resolved.startsWith(rootWithSep)) {
      throw new Error(`Refusing to resolve a storage key outside the root: ${key}`);
    }
    return resolved;
  }

  async put(key: string, data: Buffer, _contentType?: string): Promise<void> {
    const finalPath = this.resolve(key);
    const partPath = `${finalPath}.part`;
    await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
    try {
      await fs.promises.writeFile(partPath, data);
      await fs.promises.rename(partPath, finalPath);
    } catch (err) {
      await fs.promises.unlink(partPath).catch((unlinkErr: NodeJS.ErrnoException) => {
        if (unlinkErr.code !== 'ENOENT') throw unlinkErr;
      });
      throw err;
    }
  }

  async putFile(key: string, filePath: string, _contentType?: string): Promise<void> {
    const finalPath = this.resolve(key);
    const partPath = `${finalPath}.part`;
    await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
    try {
      await fs.promises.copyFile(filePath, partPath);
      await fs.promises.rename(partPath, finalPath);
    } catch (err) {
      await fs.promises.unlink(partPath).catch(() => undefined);
      throw err;
    }
  }

  async open(key: string, options?: { organizationId?: string }): Promise<{ stream: Readable; size: number } | null> {
    if (options?.organizationId && !keyBelongsTo(key, options.organizationId)) return null;
    const finalPath = this.resolve(key);
    try {
      const stat = await fs.promises.stat(finalPath);
      const stream = fs.createReadStream(finalPath);
      return { stream, size: stat.size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async remove(key: string): Promise<void> {
    const finalPath = this.resolve(key);
    await fs.promises.unlink(finalPath).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }

  async ready(): Promise<boolean> {
    try {
      await fs.promises.mkdir(this.root, { recursive: true });
      await fs.promises.access(this.root, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
}

/** The narrow slice of `S3Client` this module calls — lets unit tests inject an in-memory fake. */
export interface S3LikeClient {
  send(command: PutObjectCommand | GetObjectCommand | DeleteObjectCommand | HeadBucketCommand | HeadObjectCommand | ListObjectsV2Command): Promise<unknown>;
}

/**
 * 026 (R18, FR-021–FR-022): an S3-compatible private bucket as the storage backend, selected by
 * `STORAGE_DRIVER=s3` — same keys as the local driver, still streamed through the authorised endpoints (no
 * pre-signed links ever leave this file). `client` is injectable so unit tests can exercise the mapping logic
 * against an in-memory fake without a real S3/MinIO endpoint.
 */
/**
 * D3 P8: static keys when both are configured; otherwise `undefined`, which leaves the SDK on its default credential chain (an instance or
 * workload identity, AWS_* variables, a profile) - the way a cloud-hosted deployment authenticates without a long-lived secret.
 */
export const s3Credentials = (keys: { S3_ACCESS_KEY_ID?: string; S3_SECRET_ACCESS_KEY?: string }) =>
  keys.S3_ACCESS_KEY_ID && keys.S3_SECRET_ACCESS_KEY ? { accessKeyId: keys.S3_ACCESS_KEY_ID, secretAccessKey: keys.S3_SECRET_ACCESS_KEY } : undefined;

/** D3 (SSE check): the object the readiness probe writes and deletes - outside every clinic's prefix. */
export const READY_PROBE_KEY = '.health/ready-probe';
/** A successful write probe holds for this long; a failed one is repeated on every readiness check (health.ts already caches an answer for 3 s). */
export const WRITE_PROBE_OK_MS = 5 * 60 * 1000;

export class S3FileStorage implements FileStorage {
  private readonly client: S3LikeClient;
  private readonly serverSideEncryption?: ServerSideEncryption;
  private writeProbe: { at: number; ok: boolean } | null = null;

  constructor(private readonly bucket: string, client?: S3LikeClient, serverSideEncryption?: string) {
    this.client =
      client ??
      new S3Client({
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
        credentials: s3Credentials(env),
      });
    this.serverSideEncryption = (serverSideEncryption ?? env.S3_SERVER_SIDE_ENCRYPTION) as ServerSideEncryption | undefined;
  }

  async put(key: string, data: Buffer, contentType?: string): Promise<void> {
    await timedCall('s3', 'put', () =>
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: data,
          ContentType: contentType,
          ServerSideEncryption: this.serverSideEncryption,
          Metadata: { sha256: sha256Hex(data) },
        })
      )
    );
  }

  /** 034: streams a local file with its known length (no buffering of a large export archive). */
  async putFile(key: string, filePath: string, contentType?: string): Promise<void> {
    const { size } = await fs.promises.stat(filePath);
    await timedCall('s3', 'put', () =>
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: fs.createReadStream(filePath),
          ContentLength: size,
          ContentType: contentType,
          ServerSideEncryption: this.serverSideEncryption,
        })
      )
    );
  }

  async open(key: string, options?: { organizationId?: string }): Promise<{ stream: Readable; size: number } | null> {
    if (options?.organizationId && !keyBelongsTo(key, options.organizationId)) return null;
    // D2 (audit: an S3 "not found" counted as an outbound error and would page `obs-dependency-failing`): a missing key is an answer,
    // not a failure - it is turned into `null` INSIDE the timed call, so the log line says `ok`.
    const result = (await timedCall(
      's3',
      'get',
      async () => {
        try {
          return await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
        } catch (err) {
          if (isS3NotFound(err)) return null;
          throw err;
        }
      },
      { level: 'debug' }
    )) as { Body?: unknown; ContentLength?: number } | null;
    if (!result) return null;
    return { stream: result.Body as Readable, size: result.ContentLength ?? 0 };
  }

  async *list(): AsyncIterable<{ key: string; size: number; modified: Date }> {
    let token: string | undefined;
    do {
      const page = (await timedCall('s3', 'list', () => this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, ContinuationToken: token })), { level: 'debug' })) as {
        Contents?: { Key?: string; Size?: number; LastModified?: Date }[];
        IsTruncated?: boolean;
        NextContinuationToken?: string;
      };
      for (const item of page.Contents ?? []) if (item.Key) yield { key: item.Key, size: item.Size ?? 0, modified: item.LastModified ?? new Date(0) };
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  async remove(key: string): Promise<void> {
    await timedCall('s3', 'delete', () => this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })));
  }

  async ready(): Promise<boolean> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      return false;
    }
    return this.writable();
  }

  /**
   * D3 (SSE check): the bucket answers, but can it take an upload the way every upload is sent? A tiny PutObject with the configured
   * `S3_SERVER_SIDE_ENCRYPTION` and a DeleteObject of it. A store that refuses the encryption header ("KMS is not configured" - the bundled
   * MinIO without a key) used to pass the HeadBucket check while every document upload failed; now the API is not ready, so `deploy.sh`
   * stops before the new image and the operator reads the refusal in the log (the outbound call is logged with its error).
   */
  private async writable(): Promise<boolean> {
    const now = Date.now();
    if (this.writeProbe?.ok && now - this.writeProbe.at < WRITE_PROBE_OK_MS) return true;
    let ok = false;
    try {
      await timedCall('s3', 'ready_put', () =>
        this.client.send(
          new PutObjectCommand({ Bucket: this.bucket, Key: READY_PROBE_KEY, Body: Buffer.from('ok'), ContentType: 'text/plain', ServerSideEncryption: this.serverSideEncryption })
        )
      );
      await timedCall('s3', 'ready_delete', () => this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: READY_PROBE_KEY })));
      ok = true;
    } catch {
      ok = false;
    }
    this.writeProbe = { at: now, ok };
    return ok;
  }

  /**
   * 026 (R19, `storage-copy`): the object's size and the `sha256` metadata `put` stores, without downloading the
   * body — `null` when the key does not exist yet.
   */
  async head(key: string): Promise<{ size: number; sha256?: string } | null> {
    const result = (await timedCall(
      's3',
      'head',
      async () => {
        try {
          return await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
        } catch (err) {
          if (isS3NotFound(err)) return null;
          throw err;
        }
      },
      { level: 'debug' }
    )) as { ContentLength?: number; Metadata?: Record<string, string> } | null;
    if (!result) return null;
    return { size: result.ContentLength ?? 0, sha256: result.Metadata?.sha256 };
  }
}

export const sha256Hex = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

const isS3NotFound = (err: unknown): boolean => {
  const name = (err as { name?: string } | undefined)?.name;
  const status = (err as { $metadata?: { httpStatusCode?: number } } | undefined)?.$metadata?.httpStatusCode;
  return name === 'NoSuchKey' || name === 'NotFound' || status === 404;
};

let instance: FileStorage | null = null;

export function storage(): FileStorage {
  if (!instance) {
    instance =
      env.STORAGE_DRIVER === 's3'
        ? new S3FileStorage(env.S3_BUCKET ?? '', undefined, env.S3_SERVER_SIDE_ENCRYPTION)
        : new LocalFileStorage(env.UPLOAD_DIR);
  }
  return instance;
}

export function setStorage(s: FileStorage | null): void {
  instance = s;
}
