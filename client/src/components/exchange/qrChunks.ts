/**
 * 062 FR-044 (User Story 4): the perio QR payload is digits only (`exportPerioQr`: per tooth two digits for the number, two for the mobility, then six sites of three two-digit
 * values - 40 digits a tooth, 1,280 for a full 32-tooth exam). One code at a fixed version 4 overflowed at 114 digits and the export failed for a real exam.
 *
 * The payload is cut into numbered codes. The format a scanner reads (documented in specs/062-export-quality/spec.md, Amendment A12):
 *   each code is a numeric QR (digits only, error correction M, version chosen by the encoder) holding
 *     PP TT <up to 400 payload digits>
 *   where PP is this code's number and TT the number of codes, both two digits, 01-based ("0103" = the first of three); concatenating the data parts in the order of PP gives the payload.
 * A payload of up to 400 digits is one code ("0101" + the digits). At most 99 codes (39,600 digits) are possible; a longer payload is refused.
 */
export const QR_DIGITS_PER_CODE = 400;
export const QR_MAX_CODES = 99;

const two = (n: number) => String(n).padStart(2, '0');

export const splitQrPayload = (payload: string, size = QR_DIGITS_PER_CODE): string[] => {
  if (!/^\d+$/.test(payload)) throw new Error('qr payload must be digits only');
  const total = Math.max(1, Math.ceil(payload.length / size));
  if (total > QR_MAX_CODES) throw new Error('qr payload too long');
  return Array.from({ length: total }, (_, i) => `${two(i + 1)}${two(total)}${payload.slice(i * size, (i + 1) * size)}`);
};

/** The scanner side: the payload back from the codes in any order (the numbers in their headers say where each goes); throws when a code is missing or repeated. */
export const joinQrPayload = (codes: string[]): string => {
  const parts = codes.map((code) => ({ n: Number(code.slice(0, 2)), total: Number(code.slice(2, 4)), data: code.slice(4) }));
  const total = parts[0]?.total ?? 0;
  if (parts.length !== total || parts.some((p) => p.total !== total) || new Set(parts.map((p) => p.n)).size !== total) throw new Error('qr codes are incomplete');
  return [...parts].sort((a, b) => a.n - b.n).map((p) => p.data).join('');
};
