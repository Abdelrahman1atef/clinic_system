import type { Request, Response } from 'express';
import { env } from '../config/env';
import { AppError } from './errors';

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

/** What a cleared cookie needs: where it lives. Nothing about a lifetime, because it has none. */
export interface CookieTarget {
  name?: string;
  path?: string;
}

/**
 * What a cookie that carries a session needs. `maxAgeSeconds` is required and has no default (#470): a cookie's Max-Age is
 * the session's own remaining absolute lifetime, and a writer that substitutes a constant tells the browser a limit the
 * session does not have. It is required in the type so a new call site cannot fall back to a default by accident.
 */
export interface SessionCookieTarget extends CookieTarget {
  maxAgeSeconds: number;
}

/**
 * The lifetime to write, taken from the session that produced the token. It refuses rather than substitutes (#470): a
 * session that reaches a cookie writer without a lifetime fails the request and says so, because the alternative is a
 * silently wrong Max-Age that no assertion would catch. The type above makes this unreachable from a new call site; this
 * is the runtime backstop for a value that arrives through a cast or a hand-built object.
 */
export const cookieLifetimeOf = (session: { refresh_expires_in?: number }): number => {
  const value = session.refresh_expires_in;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new AppError(500, 'errors.service_unavailable');
  }
  return value;
};

const sessionCookieAttributes = (path: string, maxAgeSeconds?: number): string => {
  const parts = ['HttpOnly', 'SameSite=Strict', `Path=${path}`];
  if (env.COOKIE_SECURE) parts.push('Secure');
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join('; ');
};

/**
 * Sets the refresh-token cookie (login, rotation, reset, change-password, dev quick login — 026 R1). The name and path
 * default to the clinic cookie; the lifetime does not (#470).
 */
export const setSessionCookie = (res: Response, token: string, target: SessionCookieTarget): void => {
  // The type makes `target` required; a caller that reaches here through a cast can still hand over nothing at all, and a
  // destructure of `undefined` would be a TypeError from the language rather than the refusal below. `{}` is not a
  // substitute lifetime: it is what makes the missing one arrive at the check that names it.
  const { name = SESSION_COOKIE_NAME, path = COOKIE_PATH, maxAgeSeconds } = (target ?? {}) as SessionCookieTarget;
  // #470: the writer refuses rather than writing a cookie with no lifetime or a substituted one. Unreachable from a typed
  // call site, which is why it is a backstop and not a policy: a cast or a hand-built target still cannot get past it.
  if (typeof maxAgeSeconds !== 'number' || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0) {
    throw new AppError(500, 'errors.service_unavailable');
  }
  res.append('Set-Cookie', `${name}=${encodeURIComponent(token)}; ${sessionCookieAttributes(path, maxAgeSeconds)}`);
};

/** Clears the cookie (logout, a refused refresh) — same attributes, `Max-Age=0`. */
export const clearSessionCookie = (res: Response, target: CookieTarget = {}): void => {
  const { name = SESSION_COOKIE_NAME, path = COOKIE_PATH } = target;
  res.append('Set-Cookie', `${name}=; ${sessionCookieAttributes(path, 0)}`);
};
