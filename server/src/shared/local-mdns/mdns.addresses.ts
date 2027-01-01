/**
 * 079 (T029, WP-06): which of this machine's addresses the clinic publishes under its own name.
 *
 * The rule the owner set: **answer on the adapter that holds the default route, and on nothing else.** A host with a VPN client, a WSL switch, a Hyper-V
 * adapter or a second NIC has an address on each of them, and a responder that publishes all of them produces the exact outage this work removes - the
 * workstation asks for the clinic, is handed an address that only exists inside this machine, and waits. So:
 *
 *   - the primary is the source address the operating system would use to reach the default gateway (`defaultRouteAddress`);
 *   - a second address is published only when it is on the same subnet as the primary, which is the one case where a workstation can reach it too (a
 *     host with two NICs on one LAN);
 *   - when the primary cannot be determined and there is exactly one usable address, that address is published, because on a single-homed machine
 *     there is nothing to choose;
 *   - when the primary cannot be determined and there are several, nothing is published. An empty answer is the visible, diagnosable failure; a guess
 *     is the silent one.
 *
 * Pure functions over `os.networkInterfaces()` and one string, so the choice is testable on any machine without a network at all.
 */
import dgram from 'node:dgram';
import type { NetworkInterfaceInfo } from 'node:os';

export interface AdvertisableAddress {
  address: string;
  netmask: string;
}

const OCTETS = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** The address as one unsigned 32-bit number, or `null` when it is not a dotted quad. */
export const ipv4ToInt = (address: string): number | null => {
  const match = OCTETS.exec(address.trim());
  if (match === null) return null;
  const parts = match.slice(1, 5).map(Number);
  if (parts.some((part) => part > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
};

/**
 * Whether an address is one a clinic's workstation could reach: a real IPv4 address on a local network.
 *
 * Refused: loopback, the link-local range (169.254/16, which is what an adapter with no DHCP lease shows), the carrier-grade NAT range (100.64/10,
 * which is a provider's network and never a clinic's LAN), multicast, reserved, and the unspecified address.
 */
export const isAdvertisableIpv4 = (address: string): boolean => {
  const value = ipv4ToInt(address);
  if (value === null) return false;
  const first = value >>> 24;
  const second = (value >>> 16) & 0xff;
  if (first === 0 || first === 127) return false;
  if (first === 169 && second === 254) return false;
  if (first === 100 && second >= 64 && second <= 127) return false;
  if (first >= 224) return false;
  return true;
};

const usable = (entry: NetworkInterfaceInfo): AdvertisableAddress | null => {
  // Node reports `family` as 'IPv4' on current versions and as the number 4 on older ones; both are the same question.
  const family = entry.family as unknown;
  if (family !== 'IPv4' && family !== 4) return null;
  if (entry.internal) return null;
  if (!isAdvertisableIpv4(entry.address)) return null;
  return { address: entry.address, netmask: entry.netmask };
};

/** Same network, as the two adapters' own netmasks define it - not "the same first three octets", which is wrong on a /16 or a /22. */
export const sameSubnet = (left: AdvertisableAddress, right: AdvertisableAddress): boolean => {
  const leftAddress = ipv4ToInt(left.address);
  const rightAddress = ipv4ToInt(right.address);
  const leftMask = ipv4ToInt(left.netmask);
  const rightMask = ipv4ToInt(right.netmask);
  if (leftAddress === null || rightAddress === null || leftMask === null || rightMask === null) return false;
  return ((leftAddress & leftMask) >>> 0) === ((rightAddress & rightMask) >>> 0) && leftMask === rightMask;
};

/**
 * The addresses to publish, in the order a client should try them. Empty means "this machine cannot say where it is on a network", which is logged and
 * shown rather than papered over.
 */
export const selectAdvertisedAddresses = (
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
  defaultRouteAddress: string | null,
): string[] => {
  const candidates: AdvertisableAddress[] = [];
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      const address = usable(entry);
      if (address === null) continue;
      if (candidates.some((candidate) => candidate.address === address.address)) continue;
      candidates.push(address);
    }
  }
  const primary = defaultRouteAddress === null ? undefined : candidates.find((candidate) => candidate.address === defaultRouteAddress);
  if (primary !== undefined) {
    return [primary.address, ...candidates.filter((candidate) => candidate.address !== primary.address && sameSubnet(primary, candidate)).map((candidate) => candidate.address)];
  }
  if (candidates.length === 1) return [candidates[0].address];
  return [];
};

/**
 * The address the operating system would use to reach the default gateway, without sending a packet: a connected UDP socket learns its local address
 * from the route table, and closing it discards the association. No DNS lookup happens (the peer is a literal address), so this works on a clinic's
 * network with the internet down, which is the normal state of the machine this runs on.
 *
 * `null` when there is no route at all (an isolated LAN with no gateway) or the system reports the unspecified address.
 */
export const defaultRouteAddress = (): Promise<string | null> =>
  new Promise((resolve) => {
    const probe = dgram.createSocket('udp4');
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      try {
        probe.close();
      } catch {
        // A socket that never bound has nothing to close; the answer is what matters.
      }
      resolve(value);
    };
    probe.once('error', () => finish(null));
    try {
      probe.connect(53, '8.8.8.8', () => {
        try {
          const address = probe.address().address;
          finish(address === '0.0.0.0' ? null : address);
        } catch {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
