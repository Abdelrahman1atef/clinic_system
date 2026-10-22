import crypto from 'crypto';
import { env } from '../../config/env';

/** sha256 hex digest — Redis never holds a raw refresh or reset token (026 R3, hashed-tokens.test.ts). */
export const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

/** Redis key prefixes. 026 R3: every key is keyed by the *hash* of the token, never the raw value. */
export const REFRESH_KEY = (hash: string) => `refresh:${hash}`;
export const REFRESH_USER_KEY = (userId: string) => `refresh:user:${userId}`;
/** 026 R3: a 20 s window after rotation — a second tab presenting the just-rotated token gets a fresh access
 * token only (no new cookie: the winning tab's cookie is already current). */
export const REFRESH_GRACE_KEY = (hash: string) => `refresh:grace:${hash}`;
/** 026 R3: marks a rotated token as spent for the rest of its would-be lifetime — presenting it again after the
 * grace window is treated as theft (reuse detection) and revokes every session of the user. */
export const REFRESH_USED_KEY = (hash: string) => `refresh:used:${hash}`;
/** 026 R6: sct an access token's `iat_ms` must be at or after this epoch-ms value (immediate revocation). */
export const REVOKED_BEFORE_KEY = (userId: string) => `auth:revoked-before:${userId}`;
export const LOGIN_FAIL_KEY = (userId: string) => `login:fail:${userId}`;
export const LOGIN_LOCK_KEY = (userId: string) => `login:lock:${userId}`;
export const RESET_KEY = (hash: string) => `reset:${hash}`;

const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

/** "15m" / "7d" / "900" → seconds (the subset of jsonwebtoken's duration syntax used in App. B). */
export const durationToSeconds = (value: string): number => {
  const match = /^(\d+)\s*([smhd])?$/.exec(value.trim());
  if (!match) throw new Error(`Unsupported duration: ${value}`);
  return parseInt(match[1], 10) * UNITS[match[2] ?? 's'];
};

export const ACCESS_TOKEN_TTL_SECONDS = durationToSeconds(env.JWT_EXPIRES_IN);
export const REFRESH_TOKEN_TTL_SECONDS = durationToSeconds(env.JWT_REFRESH_EXPIRES_IN);
export const LOGIN_LOCK_SECONDS = env.LOGIN_LOCK_MINUTES * 60;
export const RESET_TOKEN_TTL_SECONDS = env.PASSWORD_RESET_TTL_MINUTES * 60;

/** Bytes of entropy for opaque tokens (48 bytes → 64 base64url chars, 384 bits). */
export const OPAQUE_TOKEN_BYTES = 48;

/** 026 R3: the 20-second window a concurrently-refreshing tab is answered without being treated as a thief. */
export const REFRESH_GRACE_SECONDS = 20;

export interface RefreshSession {
  user_id: string;
  organization_id: string;
  branch_id: string;
  user_agent: string | null;
  issued_at: string;
  /** 035 (§6 rule 30, research R6): this sign-in proved the person's second factor — a switch need not ask it again. */
  factor?: boolean;
}

/** The value stored at `REFRESH_GRACE_KEY` — enough to answer a grace-window refresh with a full session. */
export interface GraceRecord {
  user_id: string;
}
