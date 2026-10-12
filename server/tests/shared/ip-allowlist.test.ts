import { parseAllowlist } from '../../src/shared/ip-allowlist';

/** 027 T011: the platform allowed-address list. */
describe('parseAllowlist', () => {
  it('allows listed addresses and CIDR members only', () => {
    const list = parseAllowlist('203.0.113.7 198.51.100.0/24');
    expect(list.isAllowed('203.0.113.7')).toBe(true);
    expect(list.isAllowed('203.0.113.8')).toBe(false);
    expect(list.isAllowed('198.51.100.200')).toBe(true);
    expect(list.isAllowed('198.51.101.1')).toBe(false);
  });

  it('accepts commas and extra whitespace as separators', () => {
    const list = parseAllowlist('  203.0.113.7,198.51.100.9 ,\n10.0.0.0/8 ');
    expect(list.isAllowed('198.51.100.9')).toBe(true);
    expect(list.isAllowed('10.20.30.40')).toBe(true);
  });

  it('supports IPv6 and IPv4-mapped IPv6 client addresses', () => {
    const list = parseAllowlist('2001:db8::/32 192.0.2.10');
    expect(list.isAllowed('2001:db8:1::5')).toBe(true);
    expect(list.isAllowed('2001:db9::1')).toBe(false);
    expect(list.isAllowed('::ffff:192.0.2.10')).toBe(true);
  });

  it('denies a missing or malformed client address', () => {
    const list = parseAllowlist('203.0.113.7');
    expect(list.isAllowed(null)).toBe(false);
    expect(list.isAllowed(undefined)).toBe(false);
    expect(list.isAllowed('')).toBe(false);
    expect(list.isAllowed('not-an-ip')).toBe(false);
  });

  it('is empty, and allows nobody, when nothing is configured', () => {
    const list = parseAllowlist('');
    expect(list.empty).toBe(true);
    expect(list.isAllowed('203.0.113.7')).toBe(false);
    expect(parseAllowlist(undefined).empty).toBe(true);
  });

  it('refuses /0 and /1 ranges, bad prefixes and bad addresses at start-up', () => {
    expect(() => parseAllowlist('0.0.0.0/0')).toThrow(/too wide/);
    expect(() => parseAllowlist('128.0.0.0/1')).toThrow(/too wide/);
    expect(() => parseAllowlist('::/0')).toThrow(/too wide/);
    expect(() => parseAllowlist('10.0.0.0/33')).toThrow(/prefix/);
    expect(() => parseAllowlist('10.0.0.0/x')).toThrow(/prefix/);
    expect(() => parseAllowlist('banana')).toThrow(/not a valid/);
  });

  it('accepts the narrowest wide range (/2)', () => {
    expect(() => parseAllowlist('64.0.0.0/2')).not.toThrow();
  });
});
