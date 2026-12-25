import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requireRoles } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { getAccessRevision, getTransitionPreview, postTransition } from './transition.controller';
import { validateApplyTransition, validateTransitionPreview } from './transition.validator';

/**
 * 028: entitlements are read through the session payload and the platform-tenant routes; this module resolves them.
 * 079 WP-15 T098-04: the twelve directed access transitions live here - a preview that writes nothing, and the switch itself.
 * Switching what the clinic can do is the owner's own act, so every route is owner-only and a support session is refused.
 */
const router = Router({ caseSensitive: true });

router.use(authenticate);
router.get('/revision', requireRoles(['owner']), getAccessRevision);
router.get('/preview', requireRoles(['owner']), validateTransitionPreview, validateRequestWith(422), getTransitionPreview);
router.post('/transitions', requireRoles(['owner']), validateApplyTransition, validateRequestWith(422), postTransition);

export default router;
