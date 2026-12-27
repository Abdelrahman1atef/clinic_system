import { conflict, notFound } from '../../shared/errors';
import { env } from '../../config/env';
import { runAsOrganization } from '../../shared/request-context';
import { rootFingerprint } from './device.fingerprint';
import * as repo from './device.repository';

/**
 * 079 WP-04 T132-01 (multi-device): the exchange that admits a machine to a clinic's own network.
 *
 * The Owner reads a code off the host and types it on the machine that is joining. What comes back is exactly the two things that machine cannot
 * guess - the clinic's address, and the fingerprint of the root it will be served - and the machine compares that fingerprint with the certificate
 * it actually receives. A mismatch fails the join; it is not a warning, because a warning at that moment is a person clicking past the only check
 * that matters.
 *
 * The code is short-lived and single use (see the repository for how single use is held), and it carries the clinic: it is the code that says
 * which clinic a machine is joining, before any session exists.
 */

/** Ten minutes: long enough to walk to the other machine, short enough that a code left on a screen is not a standing invitation. */
export const CODE_TTL_MS = 10 * 60 * 1000;

const fingerprintOrRefuse = (): string => {
  const fingerprint = rootFingerprint();
  // A hosted installation has no local root, so it cannot hand one to a machine. Refusing here is the honest answer: pairing is a property of a
  // clinic that serves itself.
  if (!fingerprint) throw conflict('errors.pairing_unavailable');
  return fingerprint;
};

export const mintCode = async (organization_id: string, created_by: string | null, now: Date = new Date()) => {
  const fingerprint = fingerprintOrRefuse();
  const code = repo.generateCode();
  const expires_at = new Date(now.getTime() + CODE_TTL_MS);
  // The write runs in the clinic's own context: the policy on the table is the one every clinic table has, and a service that wrote
  // outside a context would be refused by it - which is the point of the policy.
  await runAsOrganization(organization_id, () => repo.createCode(organization_id, repo.hashCode(code), expires_at, created_by));
  return { code, expires_at, fingerprint };
};

export const join = async (input: { code: string; name: string }, now: Date = new Date()) => {
  const fingerprint = fingerprintOrRefuse();
  const row = await repo.findCodeByHash(repo.hashCode(input.code));
  // One refusal for unknown, expired and already redeemed alike: the exchange must not tell a stranger which of the three it was.
  if (!row || row.redeemed_at !== null || row.expires_at.getTime() <= now.getTime()) throw conflict('errors.pairing_code_invalid');
  // The clinic is the code's, and the device is written in that clinic's context - the code was looked up before any clinic was known, so
  // this is the moment the exchange acquires one.
  const device = await runAsOrganization(row.organization_id, () =>
    repo.redeem({ code_id: row.id, organization_id: row.organization_id, name: input.name, root_fingerprint: fingerprint, at: now })
  );
  // Lost the race: another exchange redeemed this code between the read and the claim. The claim is what decides, so this is the refusal.
  if (!device) throw conflict('errors.pairing_code_invalid');
  return { device, address: env.CLIENT_URL, fingerprint };
};

export const devices = (organization_id: string) => runAsOrganization(organization_id, () => repo.listDevices(organization_id));

/**
 * Revoking a machine is the button somebody presses when a laptop is gone, so it asks the machine nothing: it writes the row and returns. It is
 * also idempotent - a second tap answers the first tap's `revoked_at` rather than a conflict, because a person who taps twice under stress is not
 * making a mistake worth an error - and an id this clinic does not hold is a 404, not a 409, since there is nothing here to have conflicted with.
 */
export const revoke = async (id: string, organization_id: string, now: Date = new Date()) => {
  const revoked = await runAsOrganization(organization_id, () => repo.revoke(id, organization_id, now));
  if (revoked.count === 1) return { id, revoked_at: now };
  const existing = await runAsOrganization(organization_id, () => repo.findDevice(id, organization_id));
  if (!existing) throw notFound('errors.device_not_found');
  return { id, revoked_at: existing.revoked_at };
};
