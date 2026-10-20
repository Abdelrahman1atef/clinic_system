// 033 (T003; LANDING §12 — the text LCP waits for the Cairo files): writes a WOFF2 copy of a TrueType font with no
// dependency — the WOFF2 container (W3C WOFF2 §5) with the null transform on every table (glyf / loca version 3,
// the others version 0), the table data compressed with Node's built-in Brotli in font mode. Smaller gains than the
// full glyf transform, but a valid WOFF2 every browser decodes. The OFL allows conversion (font software unchanged).
//
//   node packages/ui/scripts/ttf-to-woff2.mjs <in.ttf> <out.woff2>
import fs from 'node:fs';
import zlib from 'node:zlib';

/** W3C WOFF2 §5.1 known table tags — index = position (63 = arbitrary tag follows). */
const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

/** UIntBase128: big-endian, 7 bits a byte, the high bit set on every byte but the last. */
const base128 = (value) => {
  const bytes = [];
  let v = value;
  do {
    bytes.unshift(v & 0x7f);
    v = Math.floor(v / 128);
  } while (v > 0);
  for (let i = 0; i < bytes.length - 1; i += 1) bytes[i] |= 0x80;
  return Buffer.from(bytes);
};

const round4 = (n) => (n + 3) & ~3;

export const ttfToWoff2 = (sfnt) => {
  const flavor = sfnt.readUInt32BE(0);
  if (flavor !== 0x00010000 && flavor !== 0x74727565) throw new Error('ttf-to-woff2: not a TrueType font');
  const numTables = sfnt.readUInt16BE(4);
  const tables = [];
  for (let i = 0; i < numTables; i += 1) {
    const at = 12 + i * 16;
    const tag = sfnt.toString('latin1', at, at + 4);
    const offset = sfnt.readUInt32BE(at + 8);
    const length = sfnt.readUInt32BE(at + 12);
    tables.push({ tag, data: sfnt.subarray(offset, offset + length) });
  }
  // The decoder rebuilds the font in this order; glyf must come before loca (it does when sorted by tag).
  tables.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  const directory = [];
  for (const { tag, data } of tables) {
    const index = KNOWN_TAGS.indexOf(tag);
    const nullTransform = tag === 'glyf' || tag === 'loca' ? 3 : 0;
    const flags = ((nullTransform << 6) | (index === -1 ? 63 : index)) & 0xff;
    const parts = [Buffer.from([flags])];
    if (index === -1) parts.push(Buffer.from(tag, 'latin1'));
    parts.push(base128(data.length)); // no transformLength: every table carries the null transform
    directory.push(Buffer.concat(parts));
  }
  const tableDirectory = Buffer.concat(directory);

  const stream = Buffer.concat(tables.map((t) => t.data));
  const compressed = zlib.brotliCompressSync(stream, {
    params: {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT,
      [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: stream.length,
    },
  });

  const totalSfntSize = 12 + 16 * numTables + tables.reduce((sum, t) => sum + round4(t.data.length), 0);
  const unpadded = 48 + tableDirectory.length + compressed.length;
  const length = round4(unpadded);

  const header = Buffer.alloc(48);
  header.write('wOF2', 0, 'latin1');
  header.writeUInt32BE(flavor, 4);
  header.writeUInt32BE(length, 8);
  header.writeUInt16BE(numTables, 12);
  header.writeUInt16BE(0, 14);
  header.writeUInt32BE(totalSfntSize, 16);
  header.writeUInt32BE(compressed.length, 20);
  header.writeUInt16BE(1, 24); // font version — informational
  header.writeUInt16BE(0, 26);
  // metadata and private blocks: none (offsets and lengths stay 0)

  return Buffer.concat([header, tableDirectory, compressed, Buffer.alloc(length - unpadded)]);
};

if (process.argv[1] && process.argv[1].endsWith('ttf-to-woff2.mjs')) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('usage: node ttf-to-woff2.mjs <in.ttf> <out.woff2>');
    process.exit(1);
  }
  const source = fs.readFileSync(input);
  const woff2 = ttfToWoff2(source);
  fs.writeFileSync(output, woff2);
  console.log(`${output}: ${Math.round(source.length / 1024)} KB → ${Math.round(woff2.length / 1024)} KB`);
}
