/**
 * 079 (T029, WP-06): the clinic's name, published by the clinic, on the local profile only.
 *
 * This is the wiring: which name, which addresses, when to start and when to stop. The three decisions live in their own files - the wire format in
 * `mdns.packet.ts`, which address to answer with in `mdns.addresses.ts`, and the socket in `mdns.responder.ts` - so each is testable without an
 * installation and this file stays short enough to read.
 *
 * **Local profile only.** A hosted installation answers on a public name through Caddy and the platform's DNS; publishing `clinic.local` there would
 * put a name on a datacenter network that means nothing and could collide with something that does. `EDGE_MODE=local` is what the native installer
 * writes (`deploy/env.local.example`), and it is the same switch that already decides the certificate and the origin.
 *
 * **Nothing here can stop the clinic.** A responder that cannot bind its port, cannot join the group, or cannot read the machine's address logs and
 * returns: the clinic's own machine reaches the clinic through its hosts file (127.0.0.1) whatever happens here, and a workstation that cannot resolve
 * the name gets a plain-words page with a way in, which is the failure this design makes visible rather than silent.
 */
import os from 'node:os';

import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { defaultRouteAddress, selectAdvertisedAddresses } from './mdns.addresses';
import { createMdnsResponder, type MdnsLogEvent, type MdnsResponder } from './mdns.responder';

let responder: MdnsResponder | null = null;

/**
 * The responder's events, each written as a literal first argument to the logger. FR-014 and `tests/architecture/logging.test.ts` refuse a message assembled
 * at run time, so the sentences live here and the responder reports events; one `case` per event, no fallthrough.
 */
const reportMdnsEvent = (event: MdnsLogEvent, fields?: Record<string, unknown>): void => {
  const detail = fields ?? {};
  switch (event) {
    case 'started':
      logger.info('The clinic publishes its name on the local network', detail);
      return;
    case 'stopped':
      logger.info('The clinic stopped publishing its name', detail);
      return;
    case 'joined':
      logger.info('The name lookup joined the mDNS group', detail);
      return;
    case 'join-failed':
      logger.warn('The mDNS group could not be joined on this address', detail);
      return;
    case 'heard':
      logger.info('The name lookup heard its own announcement', detail);
      return;
    case 'deaf':
      logger.warn('The name lookup heard none of its own announcement: this socket is not receiving on this machine', detail);
      return;
    case 'address-changed':
      logger.info('The address the clinic publishes changed', detail);
      return;
    case 'address-unreadable':
      logger.warn('The clinic\'s own address could not be read', detail);
      return;
    case 'announce-failed':
      logger.warn('The mDNS announcement could not be sent', detail);
      return;
    case 'answer-failed':
      logger.warn('The mDNS answer could not be sent', detail);
      return;
    case 'socket-error':
      logger.warn('The mDNS socket reported an error', detail);
      return;
  }
};

/**
 * The name to publish, or `null` when the clinic's address is not a name.
 *
 * An address that is an IP literal (or has no host at all) has nothing to resolve: a workstation reaching `https://192.168.1.20` is already reaching
 * the host by address, and publishing a name for it would be publishing a name nobody asked for. The API refuses a loopback origin, so in practice this
 * is a name.
 */
export const localMdnsName = (clientUrl: string): string | null => {
  let host: string;
  try {
    host = new URL(clientUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === '') return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  if (host.includes(':')) return null;
  return host.replace(/\.$/, '');
};

/** What this machine would publish right now: the default-route address, and nothing else (see `mdns.addresses.ts`). */
const advertised = async (): Promise<string[]> => selectAdvertisedAddresses(os.networkInterfaces(), await defaultRouteAddress());

/**
 * Start publishing, if this is a clinic's own machine. Idempotent: a second call is a no-op, so a boot path that runs twice does not bind twice.
 */
export const startLocalMdns = async (): Promise<void> => {
  if (env.EDGE_MODE !== 'local' || responder !== null) return;
  const name = localMdnsName(env.CLIENT_URL);
  if (name === null) {
    logger.warn('The clinic address is not a name, so nothing is published on the local network', { client_url: env.CLIENT_URL });
    return;
  }
  const addresses = await advertised();
  const route = addresses[0] ?? null;
  if (addresses.length === 0) {
    // Not fatal, and not silent: a machine with several adapters and no default route cannot say which one a workstation should reach, and guessing is
    // the outage this work removes. It keeps re-reading, so the answer appears as soon as the network does.
    logger.warn('The clinic cannot tell which of its addresses is on the network; nothing is published yet', { name });
  }
  const started = createMdnsResponder({
    name,
    addresses,
    membershipInterface: route ?? undefined,
    resolveAddresses: advertised,
    log: reportMdnsEvent,
  });
  try {
    await started.start();
  } catch (error) {
    // A port another process holds, or a firewall that refuses the membership: the clinic still runs, and a workstation gets the plain-words page
    // instead of a name that resolves to nothing. Not fatal, never silent.
    // Plain, and with the consequence: a machine on this network cannot find the clinic by name, so it needs the clinic's address typed in. Silence here
    // would be a clinic that is reachable and looks unreachable.
    logger.warn('The clinic could not publish its name on the local network: a workstation on this network will need the clinic address typed in', {
      name,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  responder = started;
};

/** Stop publishing and say goodbye, so a cache that heard the name drops it at once instead of serving an address that has gone. */
export const stopLocalMdns = async (): Promise<void> => {
  const current = responder;
  responder = null;
  if (current === null) return;
  await current.stop();
};

/** What is being published, for the boot log and for a test that asks. */
export const localMdnsState = (): { name: string | null; addresses: string[] } => ({
  name: responder === null ? null : localMdnsName(env.CLIENT_URL),
  addresses: responder === null ? [] : responder.addresses(),
});
