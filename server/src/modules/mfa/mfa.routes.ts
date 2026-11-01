import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import * as controller from './mfa.controller';
import { verifyFactor } from '../auth/auth.controller';
import { validateVerify, validateSetup, validateConfirm, validateCurrentCode, validateReset } from './mfa.validator';
import { signinLimit } from '../auth/auth.routes';
import { requireJsonBody } from '../../middleware/security.middleware';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/** A sign-in's challenge token is the credential; without one the caller must be signed in (turning the factor on). */
const challengeOrAuth = (req: Request, res: Response, next: NextFunction) => (req.body?.challenge_token ? next() : authenticate(req, res, next));

/** `/api/v1/auth/factor/*` — public like `/auth/login`: the challenge token (or a session) is the credential. */
export const authFactorRoutes = Router({ caseSensitive: true });
// Audit SEC-03: these three set the session cookie (or the factor), so a form post from another site is refused (415) before it counts.
authFactorRoutes.post('/verify', requireJsonBody, signinLimit, validateVerify, validateRequest, verifyFactor);
authFactorRoutes.post('/setup', requireJsonBody, signinLimit, challengeOrAuth, validateSetup, validateRequest, controller.setup);
authFactorRoutes.post('/confirm', requireJsonBody, signinLimit, challengeOrAuth, validateConfirm, validateRequest, controller.confirm);

/** `/api/v1/users/me/factor*` (self-service, no role grant) and `/users/:id/factor/reset` (Users Write) — mounted before the users router. */
export const userFactorRoutes = Router({ caseSensitive: true });
userFactorRoutes.get('/me/factor', authenticate, controller.myFactor);
userFactorRoutes.post('/me/factor/recovery-codes', authenticate, validateCurrentCode, validateRequest, controller.regenerate);
userFactorRoutes.delete('/me/factor', authenticate, validateCurrentCode, validateRequest, controller.disable);
userFactorRoutes.post('/:id/factor/reset', authenticate, requirePermission('users', 'write'), validateReset, validateRequest, controller.reset);
