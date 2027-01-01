import { Router } from 'express';
import crypto from 'crypto';
import { login, refresh, logout, forgotPassword, resetPassword, recoveryReset, changePassword, tenantStatus, installation, redeemHandoff, peekHandoff, choose, memberships, switchClinic } from './auth.controller';
import { validateLogin, validateRefresh, validateLogout, validateForgotPassword, validateResetPassword, validateRecoveryReset, validateChangePassword, validateHandoff, validateChoose, validateSwitch } from './auth.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticate } from '../../middleware/auth.middleware';
import { requireJsonBody, requireOwnOrigin, requireSameSiteRequest } from '../../middleware/security.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { clientIp } from '../../shared/request-meta';
import { env } from '../../config/env';
import { requireAllowedAddress } from '../../middleware/allowed-address.middleware';
import * as supportSession from '../support-session/support-session.controller';
import { validateExchange } from '../support-session/support-session.validator';
import { googleSignInHandlers } from './google/google-signin.controller';

const router = Router({ caseSensitive: true });

/** D5 (R8): the sign-in bucket only *peeks* — `auth.service` increments it, and only on a failed attempt. */
export const signinLimit = rateLimit({ bucket: 'signin', limit: env.RATE_LIMIT_SIGNIN, windowSeconds: 15 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false, countOnly: true });
const forgotIpLimit = rateLimit({ bucket: 'forgot', limit: env.RATE_LIMIT_FORGOT, windowSeconds: 60 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false });
/** The e-mail bucket is keyed by a hash, never the raw address (never logged either). */
const forgotEmailLimit = rateLimit({
  bucket: 'forgot-email',
  limit: 3,
  windowSeconds: 60 * 60,
  key: (req) => crypto.createHash('sha256').update(String(req.body?.email ?? '').trim().toLowerCase()).digest('hex'),
  failOpen: false,
});
const resetLimit = rateLimit({ bucket: 'reset', limit: env.RATE_LIMIT_RESET, windowSeconds: 60 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false });
/**
 * 079 (#531): the recovery-code reset on a clinic's own machine. Five attempts an hour per address, failing closed like the other credential buckets:
 * the code is a credential, and a screen that accepts guesses is a screen that shortens it. A clinic that mistypes five times waits out the window or
 * uses the Start-menu shortcut, which is the same reset and is not rate-limited (the person is already an administrator at the machine).
 */
const recoveryLimit = rateLimit({ bucket: 'recovery', limit: 5, windowSeconds: 60 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false });
const refreshLimit = rateLimit({ bucket: 'refresh', limit: env.RATE_LIMIT_REFRESH, windowSeconds: 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false, messageKey: 'errors.session_refresh_limited' });

/** #754: the two Google legs - 20 per address per 15 minutes, failing closed like the other credential buckets. */
const googleSignInLimit = rateLimit({ bucket: 'google-signin', limit: 20, windowSeconds: 15 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false });

/** 034: hand-over redemptions — 20 per address per 15 minutes. */
const handoffLimit = rateLimit({ bucket: 'handoff', limit: 20, windowSeconds: 15 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false });

/** 028 (constitution 1.4.1): the support-session exchange - 10 attempts per address per 15 minutes, counted on every try. */
const supportExchangeLimit = rateLimit({ bucket: 'support-exchange', limit: 10, windowSeconds: 15 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false });

// Spec §6 Authentication Flow + endpoints. login/forgot/reset are public by nature; refresh/logout need the
// cross-site check (026 R2) instead of a JWT — the cookie itself is the credential.
// Audit 2026-10-19 (A1-3): a sign-in is JSON only, and a refresh passes the cross-site check before it takes a slot of the
// address's refresh limit — a page on another site can no longer use up either for the whole clinic.
// 079 (#358): what the sign-in screen asks before anyone signs in - whether this installation has a trial and a sign-up.
// Public by nature, like the sign-in itself: no session, no cookie, and nothing about any clinic.
router.get('/installation', installation);
router.post('/login', requireJsonBody, signinLimit, validateLogin, validateRequest, login);
router.post('/refresh', requireOwnOrigin, refreshLimit, validateRefresh, validateRequest, refresh);
router.post('/logout', requireOwnOrigin, validateLogout, validateRequest, logout);
router.post('/forgot-password', forgotIpLimit, forgotEmailLimit, validateForgotPassword, validateRequest, forgotPassword);
// Audit SEC-03 (finish plan B1): a reset signs the person in and sets the session cookie, so it is JSON only like the sign-in.
router.post('/reset-password', requireJsonBody, resetLimit, validateResetPassword, validateRequest, resetPassword);
// 079 (#531): the offline way back in, offered by the sign-in screen on a clinic's own machine. JSON only like the reset it replaces, and refused with
// `errors.not_in_this_profile` on the hosted build, where there is a mail relay and the e-mail flow above is the way back.
router.post('/recovery-code', requireJsonBody, recoveryLimit, validateRecoveryReset, validateRequest, recoveryReset);
router.get('/status', authenticate, tenantStatus);
// 028 (§25 P47): public by nature - the one-time hand-off code from the console is the credential, accepted only from a platform address; a support token ends its own session.
router.post('/support-session', requireAllowedAddress, supportExchangeLimit, validateExchange, validateRequest, supportSession.exchange);
router.post('/support-session/end', authenticate, supportSession.endOwn);
router.post('/change-password', authenticate, validateChangePassword, validateRequest, changePassword);
// 034 (§6 rule 27): the hand-over code is the credential, redeemed only from the address it was minted for (same-site
// guard + X-Requested-With); counted against its own `handoff` bucket (C2-16: not the sign-in bucket).
router.post('/handoff/peek', handoffLimit, requireSameSiteRequest, validateHandoff, validateRequest, peekHandoff);
router.post('/handoff/redeem', handoffLimit, requireSameSiteRequest, validateHandoff, validateRequest, redeemHandoff);
// #754: Google sign-in - an extra method on the hosted web build only. Both handlers refuse themselves: 404
// `errors.not_in_this_profile` on a local installation, 503 when no OAuth client is configured, before anything is sent to Google.
router.get('/google/start', googleSignInLimit, googleSignInHandlers.start);
router.get('/google/callback', googleSignInLimit, googleSignInHandlers.callback);
// 035 (§6 rules 29–30): the chooser's token is the credential (single use, 5 minutes, bound to the person) — JSON only,
// same-site, under the sign-in bucket; switching and the list of clinics need the signed-in membership.
router.post('/choose', requireJsonBody, requireSameSiteRequest, signinLimit, validateChoose, validateRequest, choose);
router.get('/memberships', authenticate, memberships);
router.post('/switch', authenticate, requireOwnOrigin, validateSwitch, validateRequest, switchClinic);

export default router;
