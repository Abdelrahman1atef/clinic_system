import fs from 'fs';
import path from 'path';
import type { Readable } from 'stream';
import { env } from '../config/env';

/**
 * Spec §16 Module 12 (v1.4) rule 3/4, research R4 — a small storage port so the file backend can
 * move from local disk to an S3-compatible service later without touching the service layer.
 */
export interface FileStorage {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  open(key: string): Promise<{ stream: Readable; size: number } | null>;
  remove(key: string): Promise<void>;
  /** 026 (FR-017): the storage half of `GET /health/ready` — never throws, resolves `false` on any failure. */
  ready(): Promise<boolean>;
}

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

  async open(key: string): Promise<{ stream: Readable; size: number } | null> {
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

let instance: FileStorage | null = null;

export function storage(): FileStorage {
  if (!instance) {
    instance = new LocalFileStorage(env.UPLOAD_DIR);
  }
  return instance;
}

export function setStorage(s: FileStorage | null): void {
  instance = s;
}
