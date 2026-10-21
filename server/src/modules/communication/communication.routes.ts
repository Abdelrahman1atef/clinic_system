import { Router } from 'express';
import { getSettings, updateSettings } from './communication.controller';
import { validateUpdateSettings } from './communication.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/communication-settings (023, MVP v1.18 §13 rule 14, §20 *Message Templates*): the send window and
 * the automatic messages — Message Templates Write (Owner, Admin) reads and changes them. 422 for field errors.
 */
const validate422 = validateRequestWith(422);

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('message_templates', 'write'), getSettings);
router.put('/', requirePermission('message_templates', 'write'), validateUpdateSettings, validate422, updateSettings);

export default router;
