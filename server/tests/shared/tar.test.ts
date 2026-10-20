import { PassThrough, Readable } from 'node:stream';
import zlib from 'node:zlib';
import { TarWriter } from '../../src/shared/tar';
import { readTar } from '../setup/tar-reader';

/** 034 (T003; research R1): the export archive writer produces archives a standard reader understands. */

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
