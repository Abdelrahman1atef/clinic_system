import { Router } from 'express';

/**
 * 035: the identity module has no routes of its own — the person signs in, chooses and switches clinics through the auth
 * routes, changes the sign-in e-mail through `/users/me/sign-in-email`, and the console resets a shared factor through
 * platform-support.
 */
const router = Router({ caseSensitive: true });

export default router;
