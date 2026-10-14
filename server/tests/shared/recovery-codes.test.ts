import * as codes from '../../src/shared/recovery-codes';

describe('recovery codes (028 T014)', () => {
  it('generates ten codes of 16 characters (80 bits), stored only as salted hashes', () => {
    const { plain, stored } = codes.generate();
    expect(plain).toHaveLength(10);
    expect(stored).toHaveLength(10);
    for (const code of plain) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
    expect(new Set(plain).size).toBe(10);
    expect(new Set(stored.map((c) => c.salt)).size).toBe(10);
    expect(JSON.stringify(stored)).not.toContain(plain[0].replace(/-/g, ''));
    expect(stored.every((c) => c.used_at === null)).toBe(true);
    expect(codes.remaining(stored)).toBe(10);
  });

  it('accepts a code in any case, with or without dashes and spaces', () => {
    const { plain, stored } = codes.generate();
    expect(codes.indexOf(stored, plain[3])).toBe(3);
    expect(codes.indexOf(stored, plain[3].toLowerCase().replace(/-/g, ' '))).toBe(3);
    expect(codes.indexOf(stored, plain[3].replace(/-/g, ''))).toBe(3);
  });

  it('spends a code once: consume returns the next set and the same code is then refused', () => {
    const { plain, stored } = codes.generate();
    const now = new Date('2026-10-14T10:00:00Z');
    const next = codes.consume(stored, plain[0], now)!;
    expect(next[0].used_at).toBe(now.toISOString());
    expect(codes.remaining(next)).toBe(9);
    expect(codes.consume(next, plain[0])).toBeNull();
    expect(codes.consume(next, plain[1])).not.toBeNull();
    expect(stored[0].used_at).toBeNull();
  });

  it('refuses a wrong code and treats anything that is not a list as an empty set', () => {
    const { stored } = codes.generate();
    expect(codes.consume(stored, 'AAAA-BBBB-CCCC-DDDD')).toBeNull();
    for (const empty of [null, undefined, {}, 'x', 5]) {
      expect(codes.remaining(empty)).toBe(0);
      expect(codes.consume(empty, 'AAAA')).toBeNull();
    }
  });

  it('still matches codes of the shorter length platform administrators already hold', () => {
    const { plain, stored } = codes.generate(3, 10);
    expect(plain[0].replace(/-/g, '')).toHaveLength(10);
    expect(codes.indexOf(stored, plain[2])).toBe(2);
  });
});
