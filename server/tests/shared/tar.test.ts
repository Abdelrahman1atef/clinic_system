import { PassThrough, Readable } from 'node:stream';
import zlib from 'node:zlib';
import { TarWriter } from '../../src/shared/tar';

/** 034 (T003; research R1): the export archive writer produces archives a standard reader understands. */
interface Entry { path: string; data: Buffer }

/** A minimal ustar + PAX reader (enough to check what the writer produces). */
const readTar = (archive: Buffer): Entry[] => {
  const entries: Entry[] = [];
  let offset = 0;
  let paxPath: string | null = null;
  while (offset + 512 <= archive.length) {
    const block = archive.subarray(offset, offset + 512);
    if (block.every((b) => b === 0)) break;
    const field = (start: number, length: number) => block.toString('utf8', start, start + length).replace(/\0.*$/s, '');
    const size = parseInt(field(124, 12), 8);
    const type = field(156, 1);
    const stored = block.subarray(148, 156).toString('ascii');
    const copy = Buffer.from(block);
    copy.fill(0x20, 148, 156);
    expect(parseInt(stored, 8)).toBe(copy.reduce((sum, b) => sum + b, 0));
    expect(field(257, 6)).toBe('ustar');
    const data = archive.subarray(offset + 512, offset + 512 + size);
    if (type === 'x') {
      paxPath = data.toString('utf8').match(/\d+ path=(.*)\n/)![1];
    } else {
      const prefix = field(345, 155);
      const name = field(0, 100);
      entries.push({ path: paxPath ?? (prefix ? `${prefix}/${name}` : name), data: Buffer.from(data) });
      paxPath = null;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
};

const collect = (stream: PassThrough): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (c: Buffer) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });

describe('TarWriter', () => {
  it('writes buffers and streams that read back byte for byte, padded to 512-byte blocks', async () => {
    const out = new PassThrough();
    const done = collect(out);
    const tar = new TarWriter(out);
    await tar.addBuffer('manifest.json', Buffer.from('{"a":1}'));
    const big = Buffer.alloc(70_000, 7);
    await tar.addStream('files/org/doc.pdf', big.length, Readable.from([big.subarray(0, 30_000), big.subarray(30_000)]));
    await tar.addBuffer('empty.txt', Buffer.alloc(0));
    await tar.finish();
    const archive = await done;
    expect(archive.length % 512).toBe(0);
    const entries = readTar(archive);
    expect(entries.map((e) => e.path)).toEqual(['manifest.json', 'files/org/doc.pdf', 'empty.txt']);
    expect(entries[1].data.equals(big)).toBe(true);
    expect(entries[2].data.length).toBe(0);
  });

  it('keeps long paths through the prefix field, and very long or non-ASCII ones through a PAX header', async () => {
    const out = new PassThrough();
    const done = collect(out);
    const tar = new TarWriter(out);
    const viaPrefix = `files/${'a'.repeat(120)}/report.pdf`;
    const viaPax = `files/${'b'.repeat(300)}.pdf`;
    const arabic = 'files/تقرير.pdf';
    for (const path of [viaPrefix, viaPax, arabic]) await tar.addBuffer(path, Buffer.from(path));
    await tar.finish();
    expect(readTar(await done).map((e) => e.path)).toEqual([viaPrefix, viaPax, arabic]);
  });

  it('refuses a stream that does not match its announced size', async () => {
    const tar = new TarWriter(new PassThrough());
    await expect(tar.addStream('short.bin', 10, Readable.from([Buffer.alloc(4)]))).rejects.toThrow(/shorter/);
    const tar2 = new TarWriter(new PassThrough());
    await expect(tar2.addStream('long.bin', 2, Readable.from([Buffer.alloc(4)]))).rejects.toThrow(/larger/);
  });

  it('gzips into an archive gunzip can open', async () => {
    const gzip = zlib.createGzip();
    const out = new PassThrough();
    gzip.pipe(out);
    const done = collect(out);
    const tar = new TarWriter(gzip);
    await tar.addBuffer('a.txt', Buffer.from('hello'));
    await tar.finish();
    const entries = readTar(zlib.gunzipSync(await done));
    expect(entries[0]).toEqual({ path: 'a.txt', data: Buffer.from('hello') });
  });
});
