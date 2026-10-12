import { Router } from 'express';
import * as controller from './platform-auth.controller';
import {
  validateAcceptInvite, validateFactorConfirm, validateFactorSetup, validateFactorVerify, validatePlatformChangePassword, validatePlatformLogin,
  validatePlatformRefresh, validateStepUp,
} from './platform-auth.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { requirePlatformSameSite } from '../../middleware/security.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { clientIp } from '../../shared/request-meta';
import { env } from '../../config/env';

const router = Router();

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

// Signed-in routes of one's own account (every role).
router.post('/step-up', authenticatePlatform, validateStepUp, validateRequest, controller.stepUp);
router.get('/me', authenticatePlatform, controller.me);
router.post('/change-password', authenticatePlatform, requireStepUp, validatePlatformChangePassword, validateRequest, controller.changePassword);
router.post('/recovery-codes', authenticatePlatform, requireStepUp, controller.recoveryCodes);

export default router;
