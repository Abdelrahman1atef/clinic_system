import { describe, it, expect } from 'vitest';
import { joinQrPayload, splitQrPayload, QR_DIGITS_PER_CODE } from '../../../components/exchange/qrChunks';

/** The server's perio QR payload for a full exam (`exportPerioQr`): per tooth two digits for the number, two for the mobility, then six sites of three two-digit values. */
const fullExamPayload = () => {
  const digits: number[] = [];
  for (let tooth = 1; tooth <= 32; tooth += 1) {
    digits.push(tooth, tooth % 4);
    for (let site = 0; site < 6; site += 1) digits.push(2 + ((tooth + site) % 5), site % 3, (tooth + site) % 2);
  }
  return digits.map((d) => String(d).padStart(2, '0')).join('');
};

describe('QR payload split (062 FR-044, SC-005)', () => {
  it('a full 32-tooth exam is 1,280 digits and splits into numbered codes that each fit', () => {
    const payload = fullExamPayload();
    expect(payload).toHaveLength(1280);
    const codes = splitQrPayload(payload);
    expect(codes).toHaveLength(4);
    expect(codes.map((c) => c.slice(0, 4))).toEqual(['0104', '0204', '0304', '0404']);
    for (const code of codes) {
      expect(code).toMatch(/^\d+$/);
      expect(code.length).toBeLessThanOrEqual(4 + QR_DIGITS_PER_CODE);
    }
  });

  it('puts the readings back together from the codes in any order', () => {
    const payload = fullExamPayload();
    const codes = splitQrPayload(payload);
    expect(joinQrPayload([...codes].reverse())).toBe(payload);
  });

  it('a short payload is one code with its header', () => {
    expect(splitQrPayload('0102030405060708')).toEqual(['01010102030405060708']);
  });

  it('refuses a missing code and a payload that is not digits', () => {
    const codes = splitQrPayload(fullExamPayload());
    expect(() => joinQrPayload(codes.slice(1))).toThrow();
    expect(() => splitQrPayload('12ab')).toThrow();
  });
});
