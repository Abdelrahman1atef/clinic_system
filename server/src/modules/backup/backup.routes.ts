import { Router } from 'express';
import * as controller from './backup.controller';
import { authenticate } from '../../middleware/auth.middleware';
import { requireRoles } from '../../middleware/role.middleware';

/**
 * T071-02 (079 WP-05): the clinic's own view of its backups. Owners and admins only - it is a fact about the installation, and it names failure
 * reasons from the backup container, which is not something every signed-in user needs to read.
 */
const router = Router({ caseSensitive: true });
router.get('/status', authenticate, requireRoles(['owner', 'admin']), controller.status);

export default router;
