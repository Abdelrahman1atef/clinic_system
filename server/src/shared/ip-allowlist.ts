import net from 'net';

/**
 * 027 (FR-024, research R5): the platform allowed-address list. `PLATFORM_ALLOWED_IPS` is a space- or comma-separated
 * list of IPv4/IPv6 addresses and CIDR ranges — the same value feeds Caddy's `client_ip` matcher, so the proxy and the
 * API agree. `/0` and `/1` ranges would admit half the internet and are refused at start-up.
 */
export interface IpAllowlist {
  /** True when the list is empty (nothing configured). */
  empty: boolean;
  isAllowed: (ip: string | null | undefined) => boolean;
}

const MIN_PREFIX = 2;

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
    if (prefix < MIN_PREFIX) throw new Error(`PLATFORM_ALLOWED_IPS: "${entry}" is too wide (the prefix must be /${MIN_PREFIX} or longer)`);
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
