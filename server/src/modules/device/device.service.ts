import { conflict, forbidden } from '../../shared/errors';
import { canWrite, statusOf } from '../../shared/tenant-status';
import { env } from '../../config/env';
import { runAsOrganization } from '../../shared/request-context';
import prisma from '../../config/db';
import { createWithin as recordWithin } from '../audit/audit.repository';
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
  // The code and the record of who minted it are written together: a pairing code is a security action with an actor, and an audit entry that
  // could be lost while the code survives would be a record of a door that says nothing about who opened it.
  await runAsOrganization(organization_id, () =>
    prisma.$transaction(async (tx) => {
      const row = await repo.createCode(organization_id, repo.hashCode(code), expires_at, created_by, tx);
      await recordWithin(tx, {
        organization_id,
        user_id: created_by,
        action: 'create',
        entity_type: 'device_pairing_code',
        entity_id: row.id,
        description: 'pairing code minted - a machine may join this clinic with it for ten minutes',
      });
      return row;
    })
  );
  return { code, expires_at, fingerprint };
};

export const join = async (input: { code: string; name: string }, now: Date = new Date()) => {
  const fingerprint = fingerprintOrRefuse();
  const row = await repo.findCodeByHash(repo.hashCode(input.code));
  // One refusal for unknown, expired and already redeemed alike: the exchange must not tell a stranger which of the three it was.
  if (!row || row.redeemed_at !== null || row.expires_at.getTime() <= now.getTime()) throw conflict('errors.pairing_code_invalid');
  // A suspended clinic is suspended. This route is mounted before `authenticate` (the machine has no session), so the middleware's status check
  // never sees it - and a code minted in the ten minutes before a clinic was suspended would otherwise still admit a machine afterwards. The code
  // carries the clinic, so the join asks the clinic's status itself, the same way every authenticated write is refused.
  if (!canWrite(await statusOf(row.organization_id))) throw forbidden('errors.organization_read_only');
  // The clinic is the code's, and the device is written in that clinic's context - the code was looked up before any clinic was known, so
  // this is the moment the exchange acquires one.
  const device = await runAsOrganization(row.organization_id, () =>
    repo.redeem({ code_id: row.id, organization_id: row.organization_id, name: input.name, root_fingerprint: fingerprint, at: now, minted_by: row.created_by })
  );
  // Lost the race: another exchange redeemed this code between the read and the claim. The claim is what decides, so this is the refusal.
  if (!device) throw conflict('errors.pairing_code_invalid');
  return { device, address: env.CLIENT_URL, fingerprint };
};

export const devices = (organization_id: string) => runAsOrganization(organization_id, () => repo.listDevices(organization_id));
