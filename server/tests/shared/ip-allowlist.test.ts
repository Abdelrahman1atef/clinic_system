import net from 'net';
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
    const list = parseAllowlist('2001:db8::/48 192.0.2.10');
    expect(list.isAllowed('2001:db8:0:1::5')).toBe(true);
    expect(list.isAllowed('2001:db8:1::5')).toBe(false);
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

  // Audit T2-6: /0 and /1 were the only refusals - a mistyped /8 or /2 opened the console to millions of addresses.
  it('refuses a wide PUBLIC range: IPv4 needs /16 or longer, IPv6 /48 or longer', () => {
    for (const wide of ['8.0.0.0/7', '0.0.0.0/2', '64.0.0.0/2', '8.0.0.0/8', '203.0.0.0/15', '2001:db8::/32', '2001:db8::/47', '2000::/3']) {
      expect(() => parseAllowlist(wide)).toThrow(/too wide/);
    }
    expect(() => parseAllowlist('203.0.0.0/16 198.51.100.0/24 192.0.2.7/32')).not.toThrow();
    expect(() => parseAllowlist('2001:db8::/48 2001:db8:1::/64 2001:db8::1')).not.toThrow();
    expect(() => parseAllowlist('203.0.113.7')).not.toThrow(); // a single address has no prefix
  });

  it('lets a range entirely inside a private or loopback block be as wide as that block (the e2e stack lists them whole)', () => {
    expect(() => parseAllowlist('10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 127.0.0.0/8 ::1/128 fc00::/7')).not.toThrow();
    expect(() => parseAllowlist('10.0.0.0/9 172.20.0.0/14 fd00::/8')).not.toThrow(); // narrower than their blocks: inside them
    expect(parseAllowlist('10.0.0.0/8').isAllowed('10.200.1.2')).toBe(true);
  });

  it('refuses a range wider than its private block, or one that only starts inside it', () => {
    for (const wide of ['10.0.0.0/7', '172.16.0.0/11', '192.168.0.0/15', '127.0.0.0/7', 'fc00::/6', '8.0.0.0/7']) {
      expect(() => parseAllowlist(wide)).toThrow(/too wide/);
    }
  });

  // Audit T2-6 (planner's addition): ::ffff:0:0/96 is a /96 - long enough for the width rule - and still admits every IPv4 client.
  it('Node\'s BlockList really matches an IPv4 client against a range inside ::ffff:0:0/96 (why mapped ranges are refused)', () => {
    const blocks = new net.BlockList();
    blocks.addSubnet('::ffff:0:0', 96, 'ipv6');
    expect(blocks.check('1.2.3.4', 'ipv4')).toBe(true);
    expect(blocks.check('::ffff:1.2.3.4', 'ipv6')).toBe(true);
  });

  it('refuses an IPv4-mapped IPv6 range in any form, and any IPv6 range that overlaps the mapped block', () => {
    for (const mapped of ['::ffff:0:0/96', '::ffff:8.0.0.0/104', '::ffff:0808:0000/112', '0:0:0:0:0:ffff:0:0/96', '::ffff:203.0.113.0/120', '::/64', '::/49', '::ffff:0:0/80']) {
      expect(() => parseAllowlist(mapped)).toThrow(/IPv4-mapped IPv6 range.*IPv4 form/);
    }
    // the same networks written in IPv4 are the way to say it
    expect(() => parseAllowlist('203.0.113.0/24')).not.toThrow();
    expect(parseAllowlist('203.0.113.0/24').isAllowed('::ffff:203.0.113.9')).toBe(true);
    // a single mapped address is just that IPv4 address; neighbouring IPv6 ranges stay allowed
    expect(() => parseAllowlist('::ffff:203.0.113.7')).not.toThrow();
    expect(() => parseAllowlist('2001:db8::/48 fc00::/7 ::1/128 ::2/128')).not.toThrow();
  });

  it('names the rule in the start-up error so an operator knows what to change', () => {
    expect(() => parseAllowlist('8.0.0.0/7')).toThrow(/\/16 or longer for IPv4 and \/48 or longer for IPv6/);
  });
});
