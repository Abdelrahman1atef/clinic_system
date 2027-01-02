import { conflict, forbidden } from '../../shared/errors';
import { canWrite, statusOf } from '../../shared/tenant-status';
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

/** 30 minutes: long enough to walk to the other machine and finish its install, while still expiring soon enough not to be a standing invitation. */
export const CODE_TTL_MS = 30 * 60 * 1000;

const fingerprintOrRefuse = (): string => {
  const root = rootFingerprint();
  if (root.ok) return root.fingerprint;
  // Four refusals, because they are four repairs, and only one of them involves restarting anything. They used to be one sentence - "this
  // installation has no root of its own to hand a machine" - which sent a clinic looking for a missing file that was present, and then to a restart
  // that could not help, because the refusal was an ACL on the certificate.
  //
  //   unset    a hosted installation, which serves no root of its own and refuses on purpose; or an installed one whose API started before
  //            `LOCAL_CA_ROOT` was written (the settings-order defect the installer now restarts for).
  //   missing  the setting is there and no file is: the gateway has not issued its authority.
  //   denied   the certificate is there and this account may not open it: the grant `deploy/windows/setup/grant-local-ca.ps1` writes.
  //   invalid  readable and not a certificate.
  switch (root.reason) {
    case 'unset':
      throw conflict('errors.pairing_unavailable');
    case 'missing':
      throw conflict('errors.pairing_root_missing');
    case 'denied':
      throw conflict('errors.pairing_root_unreadable');
    default:
      throw conflict('errors.pairing_root_invalid');
  }
};
export const mintCode = async (organization_id: string, created_by: string, now: Date = new Date()) => {
  const fingerprint = fingerprintOrRefuse();
  const code = repo.generateCode();
  const expires_at = new Date(now.getTime() + CODE_TTL_MS);
  // The write runs in the clinic's own context: the policy on the table is the one every clinic table has, and a service that wrote
  // outside a context would be refused by it - which is the point of the policy.
  // The code and the record of who minted it are written together: a pairing code is a security action with an actor, and an audit entry that
  // could be lost while the code survives would be a record of a door that says nothing about who opened it.
  await runAsOrganization(organization_id, () => repo.createCodeWithAudit(organization_id, repo.hashCode(code), expires_at, created_by, CODE_TTL_MS / 60_000));
  return { code, expires_at, fingerprint };
};

export const join = async (input: { code: string; name: string }, now: Date = new Date()) => {
  const fingerprint = fingerprintOrRefuse();
  const row = await repo.findCodeByHash(repo.hashCode(input.code));
  // One refusal for unknown, expired and already redeemed alike: the exchange must not tell a stranger which of the three it was.
  if (!row || row.redeemed_at !== null || row.expires_at.getTime() <= now.getTime()) throw conflict('errors.pairing_code_invalid');
  // A suspended clinic is suspended. This route is mounted before `authenticate` (the machine has no session), so the middleware's status check
  // never sees it - and a code minted in the 30 minutes before a clinic was suspended would otherwise still admit a machine afterwards. The code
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
