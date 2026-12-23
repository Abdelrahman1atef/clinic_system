import type { Response } from 'express';
import { cookieLifetimeOf, setSessionCookie } from './cookies';
import { successResponse } from '../utils/response';

/**
 * 031: the answer of a step that signs someone in after a single-use link (verified sign-up, accepted invitation) — a
 * factor challenge as it is, or the login payload with the refresh token moved into the protected cookie (§6 rule 14).
 */
export const sendSignInResult = (res: Response, result: unknown, messageKey?: string) => {
  if (result && typeof result === 'object' && 'challenge' in result) return successResponse(res, result, messageKey);
  if (result && typeof result === 'object' && 'refreshToken' in result) {
    const { refreshToken, ...body } = result as { refreshToken: string } & Record<string, unknown>;
    setSessionCookie(res, refreshToken, { maxAgeSeconds: cookieLifetimeOf(result as { refresh_expires_in?: number }) });
    return successResponse(res, body, messageKey);
  }
  return successResponse(res, result ?? null, messageKey);
};
