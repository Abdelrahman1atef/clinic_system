import { promises as dns } from 'dns';
import { timedCall } from '../../shared/log/outbound';

/**
 * 034 (MVP v1.30 §25 L17, research R10): the DNS seam — a clinic proves a domain is its own with a TXT record
 * `_clinic-verify.<host>` holding its token. Tests replace the resolver; production asks the system resolver.
 */
export type TxtResolver = (name: string) => Promise<string[][]>;

const systemResolver: TxtResolver = (name) => dns.resolveTxt(name);
let resolver: TxtResolver = systemResolver;

export const setTxtResolver = (next: TxtResolver | null): void => {
  resolver = next ?? systemResolver;
};

export const verificationName = (host: string) => `_clinic-verify.${host}`;

/** True when the TXT record carries the token; a missing name, no record or a DNS failure is false. */
export const hasToken = async (host: string, token: string): Promise<boolean> => {
  try {
    const records = await timedCall('dns', 'resolve_txt', () => resolver(verificationName(host)), { level: 'debug' });
    return records.some((chunks) => chunks.join('').trim() === token);
  } catch {
    return false;
  }
};

/**
 * C3-20: the addresses a name resolves to (a CNAME chain is followed by the resolver). Tests replace it, as with the TXT resolver.
 */
export type AddressResolver = (name: string) => Promise<string[]>;

const systemAddresses: AddressResolver = async (name) => (await dns.lookup(name, { all: true })).map((a) => a.address);
let addresses: AddressResolver = systemAddresses;

export const setAddressResolver = (next: AddressResolver | null): void => {
  addresses = next ?? systemAddresses;
};

/**
 * True when `host` resolves to at least one address `target` also resolves to. No target configured = not checked (true); a name that
 * does not resolve, or a DNS failure, is false.
 */
export const pointsAtTarget = async (host: string, target: string): Promise<boolean> => {
  if (!target) return true;
  try {
    const [mine, theirs] = await Promise.all([
      timedCall('dns', 'resolve_address', () => addresses(host), { level: 'debug' }),
      timedCall('dns', 'resolve_address', () => addresses(target), { level: 'debug' }),
    ]);
    const platform = new Set(theirs);
    return mine.some((address) => platform.has(address));
  } catch {
    return false;
  }
};
