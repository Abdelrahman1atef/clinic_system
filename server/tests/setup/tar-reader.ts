import zlib from 'zlib';

/** 034: a minimal ustar + PAX reader for tests (enough to check what `shared/tar.ts` and the export builder write). */
export interface TarEntry {
  path: string;
  data: Buffer;
}

export const readTar = (archive: Buffer): TarEntry[] => {
  const entries: TarEntry[] = [];
  let offset = 0;
  let paxPath: string | null = null;
  while (offset + 512 <= archive.length) {
    const block = archive.subarray(offset, offset + 512);
    if (block.every((b) => b === 0)) break;
    const field = (start: number, length: number) => block.toString('utf8', start, start + length).replace(/\0.*$/s, '');
    const size = parseInt(field(124, 12), 8);
    const type = field(156, 1);
    // Every header must carry the ustar magic and a correct checksum (sum of the bytes, checksum field as spaces).
    const copy = Buffer.from(block);
    copy.fill(0x20, 148, 156);
    if (field(257, 6) !== 'ustar' || parseInt(block.toString('ascii', 148, 156), 8) !== copy.reduce((sum, b) => sum + b, 0)) {
      throw new Error(`tar-reader: bad header at ${offset}`);
    }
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

export const readTarGz = (archive: Buffer): TarEntry[] => readTar(zlib.gunzipSync(archive));
