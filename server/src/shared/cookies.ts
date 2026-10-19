import type { Request, Response } from 'express';
import { env } from '../config/env';
import { REFRESH_TOKEN_TTL_SECONDS } from '../modules/auth/auth.constants';

/** The only cookie the application sets: the refresh token (026 R1, D2). */
export const SESSION_COOKIE_NAME = 'clinic_rt';
/** Scoped to the auth endpoints only — the cookie is never sent on an ordinary API call. */
const COOKIE_PATH = '/api/v1/auth';

/** Reads one cookie from the raw `Cookie` header — no `cookie-parser` dependency (026 R1). */
export const readCookie = (req: Request, name: string): string | undefined => {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (key !== name) continue;
    // Audit 2026-10-19 (AUD-21): a malformed escape is no cookie of ours (`decodeURIComponent` would throw).
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
};

/** 027: the platform realm's own cookie — host-only (no Domain), scoped to the platform auth routes. */
export const PLATFORM_COOKIE = { name: 'clinic_prt', path: '/api/v1/platform/auth' } as const;

export interface CookieTarget {
  name?: string;
  path?: string;
  /** Overrides the clinic refresh-token lifetime (the platform session is 8 hours). */
  maxAgeSeconds?: number;
}

const sessionCookieAttributes = (path: string, maxAgeSeconds?: number): string => {
  const parts = ['HttpOnly', 'SameSite=Strict', `Path=${path}`];
  if (env.COOKIE_SECURE) parts.push('Secure');
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join('; ');
};

/** Sets the refresh-token cookie (login, rotation, reset, change-password, dev quick login — 026 R1). Defaults: the clinic cookie. */
export const setSessionCookie = (res: Response, token: string, target: CookieTarget = {}): void => {
  const { name = SESSION_COOKIE_NAME, path = COOKIE_PATH, maxAgeSeconds = REFRESH_TOKEN_TTL_SECONDS } = target;
  res.append('Set-Cookie', `${name}=${encodeURIComponent(token)}; ${sessionCookieAttributes(path, maxAgeSeconds)}`);
};

/** Clears the cookie (logout, a refused refresh) — same attributes, `Max-Age=0`. */
export const clearSessionCookie = (res: Response, target: CookieTarget = {}): void => {
  const { name = SESSION_COOKIE_NAME, path = COOKIE_PATH } = target;
  res.append('Set-Cookie', `${name}=; ${sessionCookieAttributes(path, 0)}`);
};
