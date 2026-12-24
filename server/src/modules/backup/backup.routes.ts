import { Router } from 'express';
import * as controller from './backup.controller';
import { validateDestination, validateRun, validateStatus } from './backup.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireRoles } from '../../middleware/role.middleware';

/**
 * T071-02 (079 WP-05): the clinic's own view of its backups. Owners and admins only - it is a fact about the installation, and it names failure
 * reasons from the backup container, which is not something every signed-in user needs to read.
 *
 * The `admin` role is allowed here on purpose and has no screen yet: the only screen that reads this is the owner-only Clinic data page, because
 * the permissions matrix is not being grown for a status readout. If a second screen ever needs it, it inherits this gate rather than a new
 * permission; if none does, the admin allowance is one line to drop. It is not wired anywhere today.
 */
const router = Router({ caseSensitive: true });
router.get('/status', authenticate, requireRoles(['owner', 'admin']), ...validateStatus, controller.status);
// T092: the two things the product may ask the recovery service for. Both are requests: the service decides, applies and records, and neither route
// writes a file the service owns.
router.put('/destination', authenticate, requireRoles(['owner', 'admin']), ...validateDestination, controller.destination);
router.post('/run', authenticate, requireRoles(['owner', 'admin']), ...validateRun, controller.runNow);

export default router;
