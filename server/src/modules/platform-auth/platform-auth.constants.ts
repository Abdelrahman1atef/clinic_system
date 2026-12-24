import crypto from 'crypto';
import { env } from '../../config/env';

/**
 * 027 (research R5, MVP v1.22 §25 P5–P9): the platform realm's token and session constants. Redis never holds a raw
 * token — every key is the sha256 of the value, like the clinic realm (026 R3).
 */
export const PLATFORM_AUDIENCE = 'platform';
export const PLATFORM_ISSUER = 'clinic-platform';

/** The signing secret: required (and different from `JWT_SECRET`) in production; a derived value elsewhere. */
export const platformSecret = (): string => env.PLATFORM_JWT_SECRET ?? `platform-realm:${env.JWT_SECRET}`;

export const ACCESS_TOKEN_TTL_SECONDS = 10 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 8 * 60 * 60;
/** A session idle for longer than this is refused on its next request or refresh. */
export const IDLE_TTL_SECONDS = 15 * 60;
export const STEP_UP_TTL_SECONDS = 5 * 60;
export { CHALLENGE_TTL_SECONDS } from '../../shared/challenge';
export const INVITE_TTL_SECONDS = 60 * 60;

/**
 * Owner decision 2026-12-24 (#694): the console asks for a password and nothing else. The second step is gone here for the same reason it went from
 * the clinic realm - one credential to keep, instead of two where the second was the one people shared, photographed or left on a sticky note beside
 * the machine. The cost is recorded in #695, and it is larger here than there: a platform account reaches every clinic.
 *
 * This is the single line the sign-in path reads. Everything that implements the second step - the challenge, the codes, the passkeys, the step-up
 * window - is still here and still tested where it does not depend on a challenge, so putting this back to `true` restores the old flow rather than
 * requiring it to be rewritten.
 */
export const SECOND_FACTOR = false;

export const MAX_FAILURES = 5;
export const BASE_LOCK_SECONDS = 15 * 60;
export const MAX_LOCK_SECONDS = 24 * 60 * 60;

export const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');
export const opaqueToken = (bytes = 48): string => crypto.randomBytes(bytes).toString('base64url');

export const REFRESH_KEY = (hash: string) => `platform:refresh:${hash}`;
export const REFRESH_ADMIN_KEY = (adminId: string) => `platform:refresh:admin:${adminId}`;
export const IDLE_KEY = (sid: string) => `platform:idle:${sid}`;
export const STEP_UP_KEY = (sid: string) => `platform:stepup:${sid}`;
export const FAIL_KEY = (adminId: string) => `platform:fail:${adminId}`;
export const LOCK_KEY = (adminId: string) => `platform:lock:${adminId}`;
export const LOCK_LEVEL_KEY = (adminId: string) => `platform:locklevel:${adminId}`;
export const INVITE_KEY = (hash: string) => `platform:invite:${hash}`;
export const REVOKED_BEFORE_KEY = (adminId: string) => `platform:revoked-before:${adminId}`;

export type ChallengePurpose = 'code' | 'factor_setup';

export interface Challenge {
  admin_id: string;
  purpose: ChallengePurpose;
  /** The base32 secret generated for a factor set-up, kept here until the first code confirms it. */
  pending_secret?: string;
}

export interface PlatformSession {
  admin_id: string;
  sid: string;
  issued_at: string;
  user_agent: string | null;
}

/** The sealed-box AAD binding a TOTP secret to its administrator. */
export const totpAad = (adminId: string): string => `platform-admin:${adminId}:totp:secret`;
