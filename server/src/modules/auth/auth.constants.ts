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
/** SEC-05 (finish plan D1): the marker of a live clinic session — it expires after an hour without a real request. */
export const IDLE_KEY = (sid: string) => `auth:idle:${sid}`;

/** C2-13: every clinic token (the 15-minute access token and the support token) names its audience and issuer; `authenticate` checks both. */
export const CLINIC_AUDIENCE = 'clinic';
export const CLINIC_ISSUER = 'clinic-api';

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

/** SEC-05 (D1; NIST SP 800-63B-4 AAL2): a session ends after 1 h without a real request, and after 12 h whatever it does. */
export const SESSION_IDLE_SECONDS = 60 * 60;
export const SESSION_ABSOLUTE_SECONDS = 12 * 60 * 60;

/**
 * The opt-in long session (remember me). The box is unchecked by default, so these apply only when somebody ticked it on
 * their own device: 12 h without a real request, and 30 days from the first sign-in whatever it does. The absolute cap
 * counts from `started_ms`, which every rotation carries over - a cap that restarted on rotation would never be reached.
 */
export const REMEMBERED_IDLE_SECONDS = 12 * 60 * 60;
export const REMEMBERED_ABSOLUTE_SECONDS = 30 * 24 * 60 * 60;
/** The refresh record and its cookie: one lifetime, both derived here. */
export const REMEMBERED_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

/** The three limits a session lives under, chosen once, from whether the person asked to stay signed in. */
export const sessionLimits = (remembered?: boolean) =>
  remembered
    ? { idle: REMEMBERED_IDLE_SECONDS, absolute: REMEMBERED_ABSOLUTE_SECONDS, refreshTtl: REMEMBERED_REFRESH_TTL_SECONDS }
    : { idle: SESSION_IDLE_SECONDS, absolute: SESSION_ABSOLUTE_SECONDS, refreshTtl: REFRESH_TOKEN_TTL_SECONDS };

/**
 * What a session has left of its absolute lifetime, in whole seconds, counted from its first sign-in (`started_ms`) - never a
 * fresh window from the moment it is asked. This is what the refresh cookie's Max-Age is set to, so a cookie cannot outlive the
 * session it belongs to: a session twenty days old that rotates gets ten days, not thirty.
 */
export const remainingAbsoluteSeconds = (startedMs: number | undefined, remembered?: boolean): number => {
  const { absolute } = sessionLimits(remembered);
  if (startedMs === undefined) return absolute;
  return Math.max(0, Math.floor((startedMs + absolute * 1000 - Date.now()) / 1000));
};

/**
 * The lifetime of the refresh record itself. An ordinary session keeps today's refresh TTL, exactly as before this change; a
 * remembered one gets the absolute lifetime it has left, so no row is left behind that the absolute cap has already killed.
 */
export const refreshRecordTtlSeconds = (session: { started_ms?: number; remembered?: boolean }): number =>
  session.remembered ? remainingAbsoluteSeconds(session.started_ms, true) : REFRESH_TOKEN_TTL_SECONDS;

export interface RefreshSession {
  user_id: string;
  organization_id: string;
  branch_id: string;
  user_agent: string | null;
  issued_at: string;
  /** 035 (§6 rule 30, research R6): this sign-in proved the person's second factor — a switch need not ask it again. */
  factor?: boolean;
  /** SEC-05: the session's id (carried over every rotation) and when the sign-in began (epoch ms — the absolute cap counts from it). */
  sid?: string;
  started_ms?: number;
  /** The person ticked *keep me signed in*: this session lives under the long limits (12 h idle, 30 days absolute). */
  remembered?: boolean;
}

/** The value stored at `REFRESH_GRACE_KEY` — enough to answer a grace-window refresh with a full session. */
export interface GraceRecord {
  user_id: string;
  /** SEC-05: the rotated session's id and sign-in time, so an answer from the grace window keeps the same limits. */
  sid?: string;
  started_ms?: number;
  /** The grace answer keeps the session's own limits, so a second tab does not shorten a remembered session. */
  remembered?: boolean;
  /** C2-10: when the rotation happened (epoch ms) - a revocation at or after it refuses the grace answer. */
  at?: number;
}
