import { Router } from 'express';
import * as controller from './signup.controller';
import { validateResend, validateSignup, validateVerify } from './signup.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { publicAddressLimit, publicContactLimit, requirePow } from '../../middleware/public.middleware';

/** 031 (MVP v1.26 §26 G21, G26): self-service sign-up on the public router. */
const router = Router({ caseSensitive: true });

const HOUR = 60 * 60;
/** G16: three sign-ups (or new links) an hour per e-mail, on top of the address limit. */
const signupContactLimit = publicContactLimit('public-signup-contact', 3, HOUR);

// The sign-up page's own read: the terms version it must send back (and 404 while sign-up is off).
router.get('/signup', controller.requireSignupEnabled, controller.options);
router.post('/signup', controller.requireSignupEnabled, publicAddressLimit, requirePow, signupContactLimit, validateSignup, validateRequest, controller.signup);
router.post('/signup/resend', controller.requireSignupEnabled, publicAddressLimit, requirePow, signupContactLimit, validateResend, validateRequest, controller.resend);
// The token is the proof (no bot check); the address limit still slows guessing.
router.post('/signup/verify', controller.requireSignupEnabled, publicAddressLimit, validateVerify, validateRequest, controller.verify);

export default router;
