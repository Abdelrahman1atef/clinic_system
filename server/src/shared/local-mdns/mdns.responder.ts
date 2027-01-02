/**
 * 079 (T029, WP-06): the clinic publishes its own name on the clinic's network, so a workstation resolves it with nothing installed there and nothing
 * kept true on that machine.
 *
 * **The two facts this rests on, both checked rather than recalled, and the reason they are written down here.** Anyone who later wants to "simplify"
 * this back to a hosts line has to delete a test as well as this comment (`tests/architecture/local-mdns.test.ts` fails when either source is gone).
 *
 *   1. **Windows resolves a single-label `.local` name with nothing installed.** The DNS Client service has carried an mDNS resolver since Windows 10
 *      1703, and Windows 11 has it too, so `clinic.local` resolves on a clinic's workstation without Bonjour, without a hosts line and without a
 *      person. Microsoft's networking team, "mDNS in the Enterprise":
 *      https://techcommunity.microsoft.com/blog/networkingblog/mdns-in-the-enterprise/3275777
 *   2. **Chromium hands address lookups for names ending in `.local` to the operating system's resolver**, so the desktop shell, Edge and Chrome all
 *      take the same path as PowerShell and a native client: "For hostnames ending in .local, the system resolver will always be used for address
 *      resolves". Chromium's host resolution notes:
 *      https://chromium.googlesource.com/chromium/src/+/main/net/dns/README.md
 *
 * Without both, this file would be a nice idea with a support burden attached: a name that resolves only inside one program's own resolver works in
 * the shell and fails in a browser, and a name that needs Bonjour installed is a name that needs a technician at every clinic.
 *
 * **What this replaces, and why it is not a hosts line.** The join used to write `<the host's LAN address> clinic.local` into the workstation's hosts
 * file. That line is a copy of an address that DHCP can move, and when it moves every workstation keeps the copy: the clinic stops answering, nothing
 * says why, and the fix is a re-join that has to delete the old line first (#1160). Here the host answers for itself with whatever address it has now,
 * so there is nothing on the workstation to go stale.
 *
 * **The answer, and only the answer.** Queries for the clinic's name are answered with A records for the addresses `mdns.addresses.ts` selected (the
 * default-route adapter and, at most, its own subnet). AAAA is answered empty on purpose: the only IPv6 address a Windows host could offer is
 * link-local, which a client cannot use without a scope id and which Chromium will try before falling back. Everything else is ignored, including
 * other hosts' names - this responder is not a name server for the network.
 */
import dgram, { type RemoteInfo, type Socket } from 'node:dgram';

import { MDNS_GROUP, MDNS_PORT, buildAddressAnswer, buildEmptyAnswer, parseQuery } from './mdns.packet';

const TYPE_A = 1;
const TYPE_AAAA = 28;

/** RFC 6762 §8.3: a record lives for 120 s unless the responder says otherwise. Shorter, because this answer is a copy of a lease that can move. */
const DEFAULT_TTL_SECONDS = 60;

/** How often the published address is re-read. A DHCP renewal that moves the host is noticed within this, and the workstation's cache follows the TTL. */
const DEFAULT_REFRESH_MS = 30_000;

/** How long after the announcement the socket asks whether it heard it. One round trip on the machine itself, so a second is generous. */
const SELF_CHECK_MS = 1_500;

/** RFC 6762 §8.3: an announcement is sent more than once, because a multicast datagram is allowed to be lost. */
const ANNOUNCE_GAP_MS = 1_000;

/**
 * What the responder reports, as an event rather than a sentence: the sentences belong in `mdns.service.ts`, where each one is a literal first argument to
 * the logger (FR-014 - the architecture test refuses a message that is built at run time).
 */
export type MdnsLogEvent =
  | 'started'
  | 'stopped'
  | 'joined'
  | 'join-failed'
  | 'deaf'
  | 'heard'
  | 'address-changed'
  | 'address-unreadable'
  | 'announce-failed'
  | 'answer-failed'
  | 'socket-error';

export interface MdnsResponderOptions {
  /** The clinic's name, as the certificate names it: `clinic.local`. */
  name: string;
  /** The addresses to publish now. The responder re-reads them through `resolveAddresses` when that is given. */
  addresses: readonly string[];
  /** 5353 in an installation. A test binds another port, and then nothing is multicast: there is no group to announce to. */
  port?: number;
  group?: string;
  ttlSeconds?: number;
  refreshMs?: number;
  /** The address to join the multicast group on: the default-route address. Omitted (or loopback) means no membership, which is the test case. */
  membershipInterface?: string;
  /** Re-read on every refresh; the default keeps `addresses`. */
  resolveAddresses?: () => Promise<string[]>;
  /** A socket factory, so a test can bind without multicast and watch what is written. */
  socketFactory?: () => Socket;
  log?: (event: MdnsLogEvent, fields?: Record<string, unknown>) => void;
}

export interface MdnsResponder {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  /** The addresses currently published. */
  addresses: () => string[];
  /** The bound port, which is what a test asks after binding port 0. */
  boundPort: () => number;
}

const isLoopback = (address: string): boolean => address.startsWith('127.') || address === '::1' || address === '0.0.0.0';

/**
 * One responder for one name. `start` binds the socket and announces; `stop` says goodbye and closes, so a cache that heard the announcement drops the
 * name at once rather than serving an address that has gone.
 */
export const createMdnsResponder = (options: MdnsResponderOptions): MdnsResponder => {
  const group = options.group ?? MDNS_GROUP;
  const port = options.port ?? MDNS_PORT;
  const ttlSeconds = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const refreshMs = options.refreshMs ?? DEFAULT_REFRESH_MS;
  const log: (event: MdnsLogEvent, fields?: Record<string, unknown>) => void = options.log ?? (() => undefined);
  const name = options.name.replace(/\.$/, '').toLowerCase();
  // Announcing to the group is only meaningful when this is the group's own port. A test on an ephemeral port answers unicast and announces nothing.
  // The membership is read again on every refresh, because a machine that had no address at boot (no lease yet) has no interface to join on until it does.
  let membership: string | null = options.membershipInterface ?? null;
  let joined = false;
  // The last failure written down, as interface and error code together, so a repeated failure is not written to the log every thirty seconds while a
  // *different* failure on the same adapter - a disabled adapter, a firewall that changed its mind - still is. It is a record of what happened, never a
  // reason to stop trying: the refresh pass below is also the retry, and a service that starts before its network is up joins on the first pass that
  // can. Cleared when a join succeeds, and when the interface itself changes.
  let deafOn: string | null = null;
  const canMulticast = (): boolean => port === MDNS_PORT && membership !== null && !isLoopback(membership);

  let socket: Socket | null = null;
  let addresses = [...options.addresses];
  let refreshTimer: NodeJS.Timeout | null = null;
  let announceTimer: NodeJS.Timeout | null = null;
  let selfCheckTimer: NodeJS.Timeout | null = null;
  let stopped = false;
  /** What the socket says it is bound to, and what it has heard. The two numbers a responder that publishes nothing cannot be diagnosed without. */
  let bound: { address: string; port: number; family: string } | null = null;
  let received = 0;
  let answered = 0;

  const boundPort = (): number => bound?.port ?? port;

  /**
   * Whether this socket can hear anything at all, asked once, a moment after the announcement. An announcement is sent to the group this socket joined,
   * so a socket that hears nothing of its own has either not joined or is not being delivered to - and on Windows both are possible while `bind` and
   * `addMembership` report success. Silence here is the difference between "the clinic published nothing" and "the clinic published and nobody asked".
   */
  const selfCheck = () => {
    if (!canMulticast()) return;
    if (selfCheckTimer !== null) clearTimeout(selfCheckTimer);
    selfCheckTimer = setTimeout(() => {
      selfCheckTimer = null;
      if (stopped) return;
      if (received === 0) {
        log('deaf', {
          group,
          interface: membership,
          bound_address: bound?.address ?? null,
          bound_port: bound?.port ?? null,
        });
      } else {
        log('heard', { datagrams: received });
      }
    }, SELF_CHECK_MS);
    selfCheckTimer.unref?.();
  };

  const sendToGroup = (packet: Buffer) => {
    if (!socket || !canMulticast()) return;
    socket.send(packet, port, group, (error) => {
      if (error) log('announce-failed', { error: error.message });
    });
  };

  const announce = (ttl = ttlSeconds) => {
    // Nothing is announced before the group is joined: an announcement from a socket that cannot receive the queries it invites is a name that caches
    // and then does not answer.
    if (!joined || addresses.length === 0) return;
    const packet = buildAddressAnswer({ id: 0, name, addresses, ttl });
    sendToGroup(packet);
    // The second announcement is the RFC's repeat; it is not a retry of a failure, and it is cancelled by `stop` like everything else here.
    if (announceTimer !== null) clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      announceTimer = null;
      if (!stopped) sendToGroup(buildAddressAnswer({ id: 0, name, addresses, ttl }));
    }, ANNOUNCE_GAP_MS);
    announceTimer.unref?.();
  };

  const answer = (message: Buffer, from: RemoteInfo) => {
    const query = parseQuery(message);
    if (query === null) return;
    let packet: Buffer | null = null;
    for (const question of query.questions) {
      if (question.name.replace(/\.$/, '') !== name) continue;
      if (question.type === TYPE_A && addresses.length > 0) {
        packet = buildAddressAnswer({ id: query.id, name, addresses, ttl: ttlSeconds });
        break;
      }
      if (question.type === TYPE_AAAA) {
        packet = buildEmptyAnswer({ id: query.id });
        break;
      }
    }
    if (packet === null || socket === null) return;
    answered += 1;
    // RFC 6762 §6.7: a query from the mDNS port is answered to the group, and one from any other port - which is what Windows' resolver sends - is
    // answered to the port that asked. A unicast reply to a legacy query is what makes a plain `Resolve-DnsName` work.
    if (from.port === port) sendToGroup(packet);
    else {
      socket.send(packet, from.port, from.address, (error) => {
        if (error) log('answer-failed', { error: error.message, to: from.address });
      });
    }
  };

  /**
   * Join the group on the address that reaches the clinic's network, once. A missing membership is not fatal: the unicast answer Windows' resolver
   * sends still arrives, so the name still resolves for a machine that asks directly; what is lost is only the multicast query.
   */
  const join = () => {
    if (joined || socket === null || !canMulticast() || membership === null) return;
    try {
      socket.addMembership(group, membership);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? null;
      // Once per failure, not once per pass: the retry below runs every refresh, and a machine whose network is not up yet would otherwise write two
      // warning lines every thirty seconds for as long as it takes. The pair is what is compared, not the interface alone, because the same adapter can
      // fail for a new reason and that reason is the one worth reading.
      const failure = `${membership}|${code ?? 'unknown'}`;
      if (deafOn !== failure) {
        log('join-failed', {
          group,
          interface: membership,
          code,
          error: error instanceof Error ? error.message : String(error),
        });
        // Deaf until it can join: the socket is not in the group, so an announcement would be a claim with nothing behind it. `bind` and `send` both
        // report success in this state, which is why it is recorded here rather than inferred from an error the caller would never see.
        log('deaf', {
          group,
          interface: membership,
          bound_address: bound?.address ?? null,
          bound_port: bound?.port ?? null,
          reason: 'join-failed',
        });
      }
      deafOn = failure;
      return;
    }
    // The announcement leaves by the interface that was joined. A machine with a VPN client, a WSL switch or a second NIC holds more than one
    // address, and the operating system's default route is not necessarily the one the group was joined on: without this the packet goes out of
    // another interface, the socket that sent it never hears its own copy, and the machine reports itself deaf while everything it calls succeeded.
    try {
      socket.setMulticastInterface(membership);
    } catch (error) {
      // Not fatal: the membership is held, so queries still arrive. Only the outgoing interface could not be pinned, and the self-check that follows
      // is what says whether the announcement was heard.
      log('socket-error', {
        error: error instanceof Error ? error.message : String(error),
        interface: membership,
      });
    }
    joined = true;
    // `recovered` is the whole point of retrying: the line after a failed join is the one that says the clinic is publishing now, and a log without it
    // reads as a machine that never came back.
    log('joined', { group, interface: membership, recovered: deafOn !== null });
    deafOn = null;
    announce();
    selfCheck();
  };

  const refresh = async () => {
    if (stopped) return;
    let next: string[];
    try {
      next = options.resolveAddresses === undefined ? addresses : await options.resolveAddresses();
    } catch (error) {
      log('address-unreadable', { error: error instanceof Error ? error.message : String(error) });
      return;
    }
    // The interface is re-read on every pass rather than pinned to the first answer. A machine that booted before its DHCP lease had nothing to join
    // on, and one that has moved networks has a different address; either way the interface to join on is whatever this pass says it is. A changed
    // interface is a fresh join, so a failure recorded against the old one does not follow it.
    const nextMembership = next[0] ?? null;
    if (nextMembership !== membership) {
      membership = nextMembership;
      joined = false;
      deafOn = null;
    }
    const changed = next.length !== addresses.length || next.some((address, index) => address !== addresses[index]);
    if (changed) {
      const previous = addresses;
      addresses = next;
      if (previous.length > 0) sendToGroup(buildAddressAnswer({ id: 0, name, addresses: previous, ttl: 0 }));
      log('address-changed', { previous, current: next });
    }
    // The join is attempted on every pass, not only when something changed: this is the retry. A failed join is retried every refreshMs, with the
    // interface read again each time, so a service that started before its network was up recovers by itself. It comes after the addresses are updated,
    // so the announcement a successful join sends carries the address this pass just read rather than the one before it.
    join();
    if (changed) announce();
  };

  return {
    start: async () => {
      const create = options.socketFactory ?? (() => dgram.createSocket({ type: 'udp4', reuseAddr: true }));
      const opened = create();
      socket = opened;
      opened.on('message', (message, from) => {
        received += 1;
        answer(message, from);
      });
      opened.on('error', (error) => log('socket-error', { error: error.message }));
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => reject(error);
        opened.once('error', onError);
        opened.bind(port, () => {
          opened.off('error', onError);
          try {
            const local = opened.address();
            bound = { address: local.address, port: local.port, family: String(local.family) };
          } catch {
            bound = null;
          }
          resolve();
        });
      });
      // `join` announces and starts the self-check when it succeeds; a join that fails is retried by the refresh pass below.
      join();
      refreshTimer = setInterval(() => void refresh(), refreshMs);
      refreshTimer.unref?.();
      log('started', {
      name,
      addresses,
      // The socket's own answer, not the port this file was configured with: a bind that landed somewhere else has to be visible in the log line that
      // says the clinic is publishing.
      bound_address: bound?.address ?? null,
      bound_port: bound?.port ?? null,
      membership_interface: membership,
      joined_group: joined,
    });
    },
    stop: async () => {
      stopped = true;
      if (refreshTimer !== null) clearInterval(refreshTimer);
      if (announceTimer !== null) clearTimeout(announceTimer);
      if (selfCheckTimer !== null) clearTimeout(selfCheckTimer);
      refreshTimer = null;
      announceTimer = null;
      selfCheckTimer = null;
      const closing = socket;
      socket = null;
      if (closing === null) return;
      if (addresses.length > 0) {
        try {
          // The goodbye goes out before the socket closes; a failure here is not worth a log line, because the process is stopping either way.
          const packet = buildAddressAnswer({ id: 0, name, addresses, ttl: 0 });
          if (canMulticast()) closing.send(packet, port, group);
        } catch {
          // Ignored on purpose: nothing downstream reads it.
        }
      }
      await new Promise<void>((resolve) => closing.close(() => resolve()));
      log('stopped', { name, datagrams_received: received, answers_sent: answered });
    },
    addresses: () => [...addresses],
    boundPort,
  };
};
