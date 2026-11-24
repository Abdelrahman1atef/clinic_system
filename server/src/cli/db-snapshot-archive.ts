import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

/** 068: accept portable relative object keys only, never archive links or host filesystem paths. */
export const safeKey = (key: string): string => {
  if (!key || /[\\:\x00-\x1f\x7f]/.test(key) || key.split('/').some((p) => !p || p === '.' || p === '..')) {
    throw new Error('Snapshot contains an unsafe file path');
  }
  return key;
};

/** Refuse symlinks/junctions in existing components, including the configured root. */
export const localPath = async (root: string, key: string): Promise<string> => {
  safeKey(key);
  const resolved = path.resolve(root);
  let current = path.parse(resolved).root;
  for (const part of [...resolved.slice(current.length).split(path.sep).filter(Boolean), ...key.split('/')]) {
    current = path.join(current, part);
    try {
      if ((await fs.promises.lstat(current)).isSymbolicLink()) throw new Error('Snapshot file path traverses a symbolic link');
    } catch (error) {
      if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }
  return current;
};

export const digestFile = async (file: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
};

export interface ArchiveEntry { file: string; size: number; sha256: string }

/** A bounded byte reader: entries may be larger than memory; only a header/PAX record is buffered. */
class Bytes {
  private buffer: Buffer = Buffer.alloc(0);
  private offset = 0;
  constructor(private readonly chunks: AsyncIterator<Buffer>) {}

  async take(size: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    let remaining = size;
    while (remaining > 0) {
      if (this.offset === this.buffer.length) {
        const next = await this.chunks.next();
        if (next.done) throw new Error('Truncated snapshot archive');
        this.buffer = next.value;
        this.offset = 0;
      }
      const length = Math.min(remaining, this.buffer.length - this.offset);
      parts.push(this.buffer.subarray(this.offset, this.offset + length));
      this.offset += length;
      remaining -= length;
    }
    return Buffer.concat(parts, size);
  }

  async end(): Promise<void> {
    if (this.buffer.subarray(this.offset).some((b) => b !== 0)) throw new Error('Trailing data in snapshot');
    for (;;) {
      const next = await this.chunks.next();
      if (next.done) return;
      if (next.value.some((b) => b !== 0)) throw new Error('Trailing data in snapshot');
    }
  }
}

const textField = (header: Buffer, start: number, length: number): string =>
  header.subarray(start, start + length).toString('utf8').replace(/\0.*$/, '');

const octalField = (header: Buffer, start: number, length: number): number => {
  const text = textField(header, start, length).trim();
  if (!/^[0-7]+$/.test(text)) throw new Error('Invalid snapshot tar header');
  const value = Number.parseInt(text, 8);
  if (!Number.isSafeInteger(value)) throw new Error('Invalid snapshot entry size');
  return value;
};

const paxPath = (data: Buffer): string => {
  let at = 0;
  let name: string | undefined;
  while (at < data.length) {
    const space = data.indexOf(32, at);
    const digits = data.subarray(at, space).toString('ascii');
    if (space < at || !/^\d+$/.test(digits)) throw new Error('Invalid snapshot PAX record');
    const length = Number(digits);
    if (!Number.isSafeInteger(length) || length <= space - at + 1 || at + length > data.length || data[at + length - 1] !== 10) {
      throw new Error('Invalid snapshot PAX length');
    }
    const record = data.subarray(space + 1, at + length - 1).toString('utf8');
    if (!record.startsWith('path=') || name !== undefined) throw new Error('Unsupported snapshot PAX record');
    name = safeKey(record.slice(5));
    at += length;
  }
  if (!name) throw new Error('Missing snapshot PAX path');
  return name;
};

/** Stage regular entries in a private directory; no extraction goes into UPLOAD_DIR before full validation. */
export const unpackSnapshot = async (archive: string, directory: string): Promise<Map<string, ArchiveEntry>> => {
  const input = fs.createReadStream(archive);
  const gzip = createGunzip();
  const done = pipeline(input, gzip);
  // Observe rejection immediately, even if a malformed tar header makes us stop reading early.
  void done.catch(() => undefined);
  const entries = new Map<string, ArchiveEntry>();
  const bytes = new Bytes(gzip[Symbol.asyncIterator]());
  let pending: string | undefined;
  try {
    for (;;) {
      const header = await bytes.take(512);
      if (header.every((b) => b === 0)) {
        if (pending || (await bytes.take(512)).some((b) => b !== 0)) throw new Error('Invalid snapshot tar footer');
        await bytes.end();
        break;
      }
      const checksum = octalField(header, 148, 8);
      const check = Buffer.from(header);
      check.fill(32, 148, 156);
      if (check.reduce((a, b) => a + b, 0) !== checksum || textField(header, 257, 5) !== 'ustar') {
        throw new Error('Invalid snapshot tar checksum or format');
      }
      const size = octalField(header, 124, 12);
      const type = textField(header, 156, 1);
      if (type === 'x') {
        if (pending || size > 65536) throw new Error('Invalid snapshot PAX header');
        pending = paxPath(await bytes.take(size));
      } else {
        if (type !== '0') throw new Error('Snapshot may contain regular files only');
        const prefix = textField(header, 345, 155);
        const name = safeKey(pending ?? `${prefix ? `${prefix}/` : ''}${textField(header, 0, 100)}`);
        pending = undefined;
        if (entries.size === 0 && name !== 'manifest.json') throw new Error('Snapshot manifest must be the first entry');
        if (entries.has(name)) throw new Error('Duplicate snapshot entry');
        const file = await localPath(directory, name);
        await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        const handle = await fs.promises.open(file, 'wx', 0o600);
        const hash = createHash('sha256');
        try {
          for (let remaining = size; remaining > 0;) {
            const part = await bytes.take(Math.min(65536, remaining));
            await handle.writeFile(part);
            hash.update(part);
            remaining -= part.length;
          }
        } finally { await handle.close(); }
        entries.set(name, { file, size, sha256: hash.digest('hex') });
      }
      const padding = (512 - size % 512) % 512;
      if ((await bytes.take(padding)).some((b) => b !== 0)) throw new Error('Invalid snapshot entry padding');
    }
    await done;
    return entries;
  } catch (error) {
    gzip.destroy();
    input.destroy();
    await done.catch(() => undefined);
    throw error;
  }
};
