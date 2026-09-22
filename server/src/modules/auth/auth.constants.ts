import { env } from '../../config/env';

/** Redis key prefixes (data-model of feature 005). */
export const REFRESH_KEY = (token: string) => `refresh:${token}`;
export const REFRESH_USER_KEY = (userId: string) => `refresh:user:${userId}`;
export const LOGIN_FAIL_KEY = (userId: string) => `login:fail:${userId}`;
export const LOGIN_LOCK_KEY = (userId: string) => `login:lock:${userId}`;
export const RESET_KEY = (token: string) => `reset:${token}`;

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

export interface RefreshSession {
  user_id: string;
  organization_id: string;
  branch_id: string;
  user_agent: string | null;
  issued_at: string;
}
