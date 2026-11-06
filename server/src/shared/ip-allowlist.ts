import net from 'net';

/**
 * 027 (FR-024, research R5): the platform allowed-address list. `PLATFORM_ALLOWED_IPS` is a space- or comma-separated
 * list of IPv4/IPv6 addresses and CIDR ranges — the same value feeds Caddy's `client_ip` matcher, so the proxy and the
 * API agree. A range that is too wide would admit a large part of the internet and is refused at start-up (audit T2-6): a PUBLIC
 * range must be `/16` or longer for IPv4 and `/48` or longer for IPv6 - a mistyped `/8` or `/2` no longer opens the console to millions
 * of addresses. A range entirely inside a private or loopback block (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, fc00::/7,
 * ::1/128) may be as wide as that block - an internal network or a test stack lists it whole. A single address is always fine. An IPv6 range
 * that overlaps the IPv4-mapped block (`::ffff:0:0/96`, e.g. `::ffff:8.0.0.0/104`) is refused whatever its prefix, because Node's BlockList
 * matches an IPv4 client against it - write the IPv4 form (for example `203.0.113.0/24`) instead.
 */
export interface IpAllowlist {
  /** True when the list is empty (nothing configured). */
  empty: boolean;
  isAllowed: (ip: string | null | undefined) => boolean;
}

/** The shortest prefix of a public range (a longer prefix is a narrower range). */
export const MIN_PUBLIC_PREFIX = { ipv4: 16, ipv6: 48 } as const;

/** Private and loopback blocks: a range entirely inside one may be listed at the block's own width. */
const PRIVATE_BLOCKS = [
  { network: '10.0.0.0', prefix: 8, type: 'ipv4' },
  { network: '172.16.0.0', prefix: 12, type: 'ipv4' },
  { network: '192.168.0.0', prefix: 16, type: 'ipv4' },
  { network: '127.0.0.0', prefix: 8, type: 'ipv4' },
  { network: 'fc00::', prefix: 7, type: 'ipv6' },
  { network: '::1', prefix: 128, type: 'ipv6' },
] as const;

/** The shortest prefix this range may have: its private block's width when it lies inside one, else the public minimum. */
const minPrefixFor = (address: string, prefix: number, type: 'ipv4' | 'ipv6'): number => {
  for (const block of PRIVATE_BLOCKS) {
    if (block.type !== type || prefix < block.prefix) continue;
    const blocks = new net.BlockList();
    blocks.addSubnet(block.network, block.prefix, block.type);
    if (blocks.check(address, type)) return block.prefix;
  }
  return MIN_PUBLIC_PREFIX[type];
};

/** An IPv6 address as one 128-bit number (accepts `::` compression and a trailing dotted IPv4 part). */
const ipv6ToBigInt = (address: string): bigint => {
  let text = address.toLowerCase();
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail !== undefined && tail !== '' ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.reduce((value, group) => (value << 16n) | BigInt(`0x${group || '0'}`), 0n);
};

/** The IPv4-mapped block `::ffff:0:0/96`: Node's BlockList matches an IPv4 client against a range inside it (checked in tests/shared/ip-allowlist.test.ts). */
const MAPPED_BASE = 0xffffn << 32n;
const MAPPED_END = MAPPED_BASE + (1n << 32n) - 1n;

/** True when an IPv6 range [address/prefix] overlaps the IPv4-mapped block - it would then admit IPv4 clients, however long its prefix. */
const overlapsMapped = (address: string, prefix: number): boolean => {
  const size = 1n << BigInt(128 - prefix);
  const base = (ipv6ToBigInt(address) / size) * size;
  return base <= MAPPED_END && base + size - 1n >= MAPPED_BASE;
};

const toMapped4 = (ip: string): string => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return mapped ? mapped[1] : ip;
};

export const parseAllowlist = (raw: string | undefined): IpAllowlist => {
  const list = new net.BlockList();
  const entries = (raw ?? '').split(/[\s,]+/).filter(Boolean);
  for (const entry of entries) {
    const [address, prefixText] = entry.split('/');
    const family = net.isIP(address);
    if (family === 0) throw new Error(`PLATFORM_ALLOWED_IPS: "${entry}" is not a valid address or range`);
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefixText === undefined) {
      list.addAddress(address, type);
      continue;
    }
    const max = family === 4 ? 32 : 128;
    if (!/^\d+$/.test(prefixText) || Number(prefixText) > max) {
      throw new Error(`PLATFORM_ALLOWED_IPS: "${entry}" has an invalid prefix length`);
    }
    const prefix = Number(prefixText);
    const minimum = minPrefixFor(address, prefix, type);
    if (prefix < minimum) {
      throw new Error(
        `PLATFORM_ALLOWED_IPS: "${entry}" is too wide (a public range must be /${MIN_PUBLIC_PREFIX.ipv4} or longer for IPv4 and /${MIN_PUBLIC_PREFIX.ipv6} or longer for IPv6; a private or loopback block may be listed at its own width)`
      );
    }
    // Audit T2-6: an IPv6 range that overlaps `::ffff:0:0/96` is matched by IPv4 clients too (`::ffff:0:0/96` itself is a /96, long enough for the width rule,
    // yet admits every IPv4 address) - write the IPv4 form of what is meant. The width rule runs first, so `::/0` is "too wide".
    if (type === 'ipv6' && overlapsMapped(address, prefix)) {
      throw new Error(`PLATFORM_ALLOWED_IPS: "${entry}" is an IPv4-mapped IPv6 range (it would match IPv4 clients) - write the IPv4 form, for example 203.0.113.0/24`);
    }
    list.addSubnet(address, prefix, type);
  }
  return {
    empty: entries.length === 0,
    isAllowed: (ip) => {
      if (!ip) return false;
      const candidate = toMapped4(ip);
      const family = net.isIP(candidate);
      if (family === 0) return false;
      return list.check(candidate, family === 4 ? 'ipv4' : 'ipv6');
    },
  };
};
