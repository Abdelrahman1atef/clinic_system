import { Router, type NextFunction, type Request, type Response } from 'express';
import * as controller from './platform-auth.controller';
import {
  validatePasskeyId, validatePasskeyName, validatePasskeyOptions, validatePasskeyVerify, validateAcceptInvite, validateFactorConfirm, validateFactorSetup, validateFactorVerify, validatePlatformChangePassword, validatePlatformLogin,
  validatePlatformRefresh, validateStepUp, validateTheme,
} from './platform-auth.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { requirePlatformSameSite } from '../../middleware/security.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { clientIp } from '../../shared/request-meta';
import { env } from '../../config/env';

const router = Router({ caseSensitive: true });

/** The per-address limit of every sign-in step (login, factor, invitation): fail closed when Redis is down. */
const signinLimit = rateLimit({
  bucket: 'platform-signin',
  limit: env.RATE_LIMIT_SIGNIN,
  windowSeconds: 15 * 60,
  key: (req) => clientIp(req) ?? 'unknown',
  failOpen: false,
});
const refreshLimit = rateLimit({
  bucket: 'platform-refresh',
  limit: env.RATE_LIMIT_REFRESH,
  windowSeconds: 60,
  key: (req) => clientIp(req) ?? 'unknown',
  failOpen: false,
});

// Sign-in routes: allowed address (applied on the whole platform router) -> per-address limit -> validator ->
// controller. No platform token yet — the challenge token, the invitation token or the cookie is the credential
// (constitution 1.3.1).
router.post('/login', signinLimit, validatePlatformLogin, validateRequest, controller.login);
router.post('/factor/setup', signinLimit, validateFactorSetup, validateRequest, controller.factorSetup);
router.post('/factor/confirm', signinLimit, validateFactorConfirm, validateRequest, controller.factorConfirm);
router.post('/factor/verify', signinLimit, validateFactorVerify, validateRequest, controller.factorVerify);
router.post('/refresh', refreshLimit, requirePlatformSameSite, validatePlatformRefresh, validateRequest, controller.refresh);
router.post('/logout', requirePlatformSameSite, controller.logout);
router.post('/accept-invite', signinLimit, validateAcceptInvite, validateRequest, controller.acceptInvite);

// 028 US10: the passkey ceremonies. With a challenge token in the body it is the sign-in second step (no platform token yet);
// without one it is a step-up of the signed-in session.
const signInOrSession = (req: Request, res: Response, next: NextFunction) =>
  req.body?.challenge_token ? signinLimit(req, res, next) : authenticatePlatform(req, res, next);
router.post('/passkey/options', signInOrSession, validatePasskeyOptions, validateRequest, controller.passkeyOptions);
router.post('/passkey/verify', signInOrSession, validatePasskeyVerify, validateRequest, controller.passkeyVerify);

// Signed-in routes of one's own account (every role).
// #694: step-up is now a password prompt, so it carries the sign-in limiter - the same per-address budget as the login it re-enters, failing closed
// when the store is down. A password prompt that can be guessed faster than the login form would be a gate in name only.
router.post('/step-up', signinLimit, authenticatePlatform, validateStepUp, validateRequest, controller.stepUp);
router.get('/me', authenticatePlatform, controller.me);
router.put('/me/theme', authenticatePlatform, validateTheme, validateRequest, controller.setTheme);
router.post('/change-password', authenticatePlatform, requireStepUp, validatePlatformChangePassword, validateRequest, controller.changePassword);
router.post('/recovery-codes', authenticatePlatform, requireStepUp, controller.recoveryCodes);
router.get('/passkeys', authenticatePlatform, controller.passkeys);
router.post('/passkeys/options', authenticatePlatform, requireStepUp, controller.passkeyRegistrationOptions);
router.post('/passkeys', authenticatePlatform, requireStepUp, validatePasskeyName, validateRequest, controller.passkeyRegister);
router.delete('/passkeys/:id', authenticatePlatform, requireStepUp, validatePasskeyId, validateRequest, controller.passkeyRemove);

export default router;
