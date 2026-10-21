import { once } from 'node:events';
import type { Readable, Writable } from 'node:stream';

/**
 * 034 (MVP v1.30 §25 L1; research R1): a small streaming writer of POSIX ustar archives — what the whole-clinic export
 * is packed into (then gzip). Entries are regular files only; a path longer than the ustar fields, or one that is not
 * plain ASCII, gets a PAX extended header first. Writes respect back-pressure; a stream that yields a different number
 * of bytes than announced fails the archive instead of corrupting it.
 */
const BLOCK = 512;

const octal = (value: number, width: number): string => value.toString(8).padStart(width - 1, '0') + '\0';

const isPlainAscii = (text: string): boolean => /^[\x20-\x7e]*$/.test(text);

/** Splits a path into ustar `prefix` (≤ 155) and `name` (≤ 100) at a slash, or null when it cannot. */
const splitUstar = (path: string): { prefix: string; name: string } | null => {
  if (Buffer.byteLength(path) <= 100) return { prefix: '', name: path };
  for (let i = path.length - 1; i > 0; i -= 1) {
    if (path[i] !== '/') continue;
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100 && name.length > 0) return { prefix, name };
  }
  return null;
};

const header = (fields: { name: string; prefix: string; size: number; mtime: number; type: '0' | 'x' }): Buffer => {
  const block = Buffer.alloc(BLOCK, 0);
  block.write(fields.name, 0, 100, 'utf8');
  block.write(octal(0o644, 8), 100, 8, 'ascii'); // mode
  block.write(octal(0, 8), 108, 8, 'ascii'); // uid
  block.write(octal(0, 8), 116, 8, 'ascii'); // gid
  block.write(octal(fields.size, 12), 124, 12, 'ascii');
  block.write(octal(fields.mtime, 12), 136, 12, 'ascii');
  block.write('        ', 148, 8, 'ascii'); // checksum placeholder (spaces)
  block.write(fields.type, 156, 1, 'ascii');
  block.write('ustar\0', 257, 6, 'ascii');
  block.write('00', 263, 2, 'ascii');
  block.write(fields.prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return block;
};

/** A PAX record: "<length> path=<value>\n", where <length> counts the whole record including itself. */
const paxRecord = (key: string, value: string): Buffer => {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (String(length).length + Buffer.byteLength(body) !== length) length = String(length).length + Buffer.byteLength(body);
  return Buffer.from(`${length}${body}`, 'utf8');
};

export class TarWriter {
  private readonly mtime = Math.floor(Date.now() / 1000);
  private finished = false;

  constructor(private readonly out: Writable) {}

  private async write(chunk: Buffer): Promise<void> {
    if (!this.out.write(chunk)) await once(this.out, 'drain');
  }

  private async pad(size: number): Promise<void> {
    const rest = size % BLOCK;
    if (rest) await this.write(Buffer.alloc(BLOCK - rest, 0));
  }

  private async entryHeader(path: string, size: number): Promise<void> {
    if (this.finished) throw new Error('tar: archive already finished');
    const clean = path.replace(/^\/+/, '');
    const split = isPlainAscii(clean) ? splitUstar(clean) : null;
    if (split) {
      await this.write(header({ name: split.name, prefix: split.prefix, size, mtime: this.mtime, type: '0' }));
      return;
    }
    const pax = paxRecord('path', clean);
    await this.write(header({ name: 'PaxHeader', prefix: '', size: pax.length, mtime: this.mtime, type: 'x' }));
    await this.write(pax);
    await this.pad(pax.length);
    await this.write(header({ name: clean.slice(-100).replace(/[^\x20-\x7e]/g, '_'), prefix: '', size, mtime: this.mtime, type: '0' }));
  }

  /** Adds a file whose content is already in memory. */
  async addBuffer(path: string, data: Buffer): Promise<void> {
    await this.entryHeader(path, data.length);
    await this.write(data);
    await this.pad(data.length);
  }

  /** Adds a file streamed from `source`, which must yield exactly `size` bytes. */
  async addStream(path: string, size: number, source: Readable): Promise<void> {
    await this.entryHeader(path, size);
    let written = 0;
    for await (const chunk of source) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      written += buffer.length;
      if (written > size) throw new Error(`tar: ${path} is larger than announced`);
      await this.write(buffer);
    }
    if (written !== size) throw new Error(`tar: ${path} is shorter than announced`);
    await this.pad(size);
  }

  /** Writes the two closing zero blocks and ends the output stream. */
  async finish(): Promise<void> {
    if (this.finished) return;
    await this.write(Buffer.alloc(BLOCK * 2, 0));
    this.finished = true;
    this.out.end();
    await once(this.out, 'finish');
  }
}
