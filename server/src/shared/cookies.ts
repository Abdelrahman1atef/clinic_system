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
    if (key === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
};

const sessionCookieAttributes = (maxAgeSeconds?: number): string => {
  const parts = ['HttpOnly', 'SameSite=Strict', `Path=${COOKIE_PATH}`];
  if (env.COOKIE_SECURE) parts.push('Secure');
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join('; ');
};

/** Sets the refresh-token cookie (login, rotation, reset, change-password, dev quick login — 026 R1). */
export const setSessionCookie = (res: Response, token: string): void => {
  res.append('Set-Cookie', `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${sessionCookieAttributes(REFRESH_TOKEN_TTL_SECONDS)}`);
};

/** Clears the cookie (logout, a refused refresh) — same attributes, `Max-Age=0`. */
export const clearSessionCookie = (res: Response): void => {
  res.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${sessionCookieAttributes(0)}`);
};
