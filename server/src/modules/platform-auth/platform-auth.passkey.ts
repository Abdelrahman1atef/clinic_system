import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import { consumeChallenge, storeChallenge } from '../../shared/challenge';
import * as adminRepository from '../platform-admin/platform-admin.repository';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as authService from './platform-auth.service';
import * as repo from './platform-auth.repository';
import * as passkeys from './platform-passkey.repository';
import { STEP_UP_TTL_SECONDS } from './platform-auth.constants';

/**
 * 028 US10 (FR-043-FR-044a, MVP v1.23 section 25 P53, research R7/R8): passkeys for platform administrators - register
 * (after step-up), sign in as the second step, step up, remove. The relying-party id is the console's host (`ADMIN_URL`),
 * user verification is always required, and the ceremony's challenge lives in Redis for five minutes and is used once.
 * A counter that does not increase is flagged, not refused: synced passkeys keep it at zero and some device-bound ones
 * misreport it.
 */
const NAMESPACE = 'platform-passkey';

interface Ceremony {
  admin_id: string;
  challenge: string;
}

const rpID = (): string => new URL(env.ADMIN_URL).hostname;
const origin = (): string => new URL(env.ADMIN_URL).origin;

type Admin = adminRepository.PlatformAdminRow;
type Translate = (key: string, options?: Record<string, unknown>) => string;

const invalid = () => new AppError(422, 'errors.passkey_invalid');

const mail = (admin: Admin, t: Translate, kind: 'passkey_added' | 'passkey_removed', name: string) =>
  authService.securityMail(admin, t, kind, { name });

export const present = (row: passkeys.PasskeyRow) => ({
  id: row.id,
  name: row.name,
  created_at: row.created_at,
  last_used_at: row.last_used_at,
  backup_eligible: row.backup_eligible,
});

export const list = async (adminId: string) => (await passkeys.listForAdmin(adminId)).map(present);

const descriptors = (rows: passkeys.PasskeyRow[]) => rows.map((p) => ({ id: p.credential_id, transports: p.transports as AuthenticatorTransport[] }));

const asCredential = (row: passkeys.PasskeyRow) => ({
  id: row.credential_id,
  publicKey: new Uint8Array(row.public_key),
  // The library would refuse a counter that did not increase; this module flags it instead (see `check`).
  counter: 0,
  transports: row.transports as AuthenticatorTransport[],
});

// ---- registration -----------------------------------------------------------------------------------------------------

export const registrationOptions = async (adminId: string) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin) throw new AppError(401, 'errors.platform_unauthorized');
  const options = await generateRegistrationOptions({
    rpName: env.WEBAUTHN_RP_NAME,
    rpID: rpID(),
    userName: admin.email,
    userDisplayName: admin.name,
    userID: new TextEncoder().encode(admin.id),
    attestationType: 'none',
    excludeCredentials: descriptors(await passkeys.listForAdmin(adminId)),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  await storeChallenge(NAMESPACE, `reg:${adminId}`, { admin_id: adminId, challenge: options.challenge } satisfies Ceremony);
  return options;
};

export const register = async (adminId: string, name: string, response: RegistrationResponseJSON, t: Translate) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin) throw new AppError(401, 'errors.platform_unauthorized');
  const ceremony = await consumeChallenge<Ceremony>(NAMESPACE, `reg:${adminId}`);
  if (!ceremony || ceremony.admin_id !== adminId) throw invalid();
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response, expectedChallenge: ceremony.challenge, expectedOrigin: origin(), expectedRPID: rpID(), requireUserVerification: true,
    });
  } catch {
    throw invalid();
  }
  if (!verified.verified || !verified.registrationInfo) throw invalid();
  const { credential, credentialDeviceType, credentialBackedUp } = verified.registrationInfo;
  if (await passkeys.findByCredentialId(credential.id)) throw new AppError(409, 'errors.passkey_exists');
  const row = await passkeys.create({
    platform_admin_id: adminId,
    name,
    credential_id: credential.id,
    public_key: credential.publicKey,
    sign_count: credential.counter,
    backup_eligible: credentialDeviceType === 'multiDevice',
    backup_state: credentialBackedUp,
    transports: credential.transports ?? response.response.transports ?? [],
  });
  await mail(admin, t, 'passkey_added', name);
  return present(row);
};

export const remove = async (adminId: string, id: string, t: Translate): Promise<{ name: string }> => {
  const row = await passkeys.findOwned(id, adminId);
  const admin = await adminRepository.findById(adminId);
  if (!row || !admin) throw new AppError(404, 'errors.passkey_not_found');
  await passkeys.remove(row.id);
  await mail(admin, t, 'passkey_removed', row.name);
  return { name: row.name };
};

// ---- assertions (sign-in second step and step-up) -------------------------------------------------------------------------

const requestOptions = async (admin: Admin, key: string) => {
  const rows = await passkeys.listForAdmin(admin.id);
  if (rows.length === 0) throw new AppError(409, 'errors.passkey_none');
  const options = await generateAuthenticationOptions({ rpID: rpID(), allowCredentials: descriptors(rows), userVerification: 'required' });
  await storeChallenge(NAMESPACE, key, { admin_id: admin.id, challenge: options.challenge } satisfies Ceremony);
  return options;
};

/** Checks one assertion against the administrator's own passkeys; a bad one counts toward the sign-in lock-out. */
const assert = async (admin: Admin, key: string, response: AuthenticationResponseJSON): Promise<void> => {
  const ceremony = await consumeChallenge<Ceremony>(NAMESPACE, key);
  if (!ceremony || ceremony.admin_id !== admin.id) throw invalid();
  const row = await passkeys.findByCredentialId(response.id);
  if (!row || row.platform_admin_id !== admin.id) return authService.failAttempt(admin.id, 'errors.passkey_invalid');
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response, expectedChallenge: ceremony.challenge, expectedOrigin: origin(), expectedRPID: rpID(), credential: asCredential(row), requireUserVerification: true,
    });
  } catch {
    return authService.failAttempt(admin.id, 'errors.passkey_invalid');
  }
  if (!result.verified) return authService.failAttempt(admin.id, 'errors.passkey_invalid');

  const stored = Number(row.sign_count);
  const next = result.authenticationInfo.newCounter;
  // Both zero is normal (synced passkeys). A counter that went backwards is a possible clone: flag it, keep the sign-in.
  if ((next > 0 || stored > 0) && next <= stored) {
    platformAuditService.recordQuietly({
      platform_admin_id: admin.id, role: admin.role, action: 'auth.passkey_counter_regression', target_type: 'platform_admin', target_id: admin.id,
      outcome: 'success', changes: { passkey_id: row.id, stored, received: next, backup_eligible: row.backup_eligible },
    });
  }
  await passkeys.touch(row.id, Math.max(stored, next), result.authenticationInfo.credentialBackedUp);
};

export const signInOptions = async (challengeToken: string) => {
  const { admin } = await authService.challengeOf(challengeToken, 'code');
  await authService.assertNotLocked(admin.id);
  return requestOptions(admin, `si:${challengeToken}`);
};

export const signInVerify = async (challengeToken: string, response: AuthenticationResponseJSON, ctx: authService.PlatformContext) => {
  const { admin } = await authService.challengeOf(challengeToken, 'code');
  await authService.assertNotLocked(admin.id);
  await assert(admin, `si:${challengeToken}`, response);
  await repo.deleteChallenge(challengeToken);
  await repo.clearFailures(admin.id);
  await adminRepository.touchLogin(admin.id);
  return { ...(await authService.startSession(admin, ctx)), recovery_codes_left: authService.recoveryCodesLeft(admin) };
};

export const stepUpOptions = async (adminId: string, sid: string) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin || admin.status !== 'active') throw new AppError(401, 'errors.platform_unauthorized');
  await authService.assertNotLocked(admin.id);
  return requestOptions(admin, `su:${sid}`);
};

export const stepUpVerify = async (adminId: string, sid: string, response: AuthenticationResponseJSON) => {
  const admin = await adminRepository.findById(adminId);
  if (!admin || admin.status !== 'active') throw new AppError(401, 'errors.platform_unauthorized');
  await authService.assertNotLocked(admin.id);
  await assert(admin, `su:${sid}`, response);
  await repo.clearFailures(admin.id);
  await repo.grantStepUp(sid);
  const until = new Date(Date.now() + STEP_UP_TTL_SECONDS * 1000).toISOString();
  return { valid_until: until, step_up_until: until };
};
