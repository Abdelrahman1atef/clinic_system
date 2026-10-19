import { Router } from 'express';
import { addToWaitlist, listWaitlist, updateWaitlist, removeFromWaitlist } from './waitlist.controller';
import { validateCreateWaitlist, validateListWaitlist, validateUpdateWaitlist, validateWaitlistId } from './waitlist.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

// The waitlist is part of appointment management (spec §8) and shares its §20 permissions.
router.post('/', requirePermission('appointments', 'create'), validateCreateWaitlist, validateRequest, addToWaitlist);
router.get('/', requirePermission('appointments', 'read'), validateListWaitlist, validateRequest, listWaitlist);
router.put('/:id', requirePermission('appointments', 'update'), validateUpdateWaitlist, validateRequest, updateWaitlist);
router.delete('/:id', requirePermission('appointments', 'delete'), validateWaitlistId, validateRequest, removeFromWaitlist);

export default router;
