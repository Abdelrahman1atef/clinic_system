/**
 * 032 (MVP v1.27 §25 rule B16; research R8): the ZATCA QR payload — tag-length-value records, base64. Phase 2 uses
 * tags 1–9: seller name, VAT number, timestamp, total with VAT, VAT total, invoice hash, signature, public key and the
 * stamp signature. Lengths are one byte (values over 255 bytes are refused).
 */
export const encodeTlv = (values: readonly (string | Buffer)[]): string => {
  const parts: Buffer[] = [];
  values.forEach((value, index) => {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
    if (bytes.length > 255) throw new Error(`TLV tag ${index + 1} is longer than 255 bytes`);
    parts.push(Buffer.from([index + 1, bytes.length]), bytes);
  });
  return Buffer.concat(parts).toString('base64');
};

/** Reads a TLV payload back into `{ tag: bytes }` (tests and the console's check). */
export const decodeTlv = (payload: string): Map<number, Buffer> => {
  const bytes = Buffer.from(payload, 'base64');
  const tags = new Map<number, Buffer>();
  let i = 0;
  while (i + 2 <= bytes.length) {
    const tag = bytes[i];
    const length = bytes[i + 1];
    tags.set(tag, bytes.subarray(i + 2, i + 2 + length));
    i += 2 + length;
  }
  return tags;
};
