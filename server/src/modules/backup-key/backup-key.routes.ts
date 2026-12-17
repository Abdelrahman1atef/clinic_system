import { Router } from 'express';
import * as controller from './backup-key.controller';
import { validateCustody } from './backup-key.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireRoles } from '../../middleware/role.middleware';

/**
 * T038-02 (079 WP-05): the custody record, read only. There is deliberately no POST here: a record of who holds the key is written by
 * `cli/custody-record.ts` on the installation's owner connection, and `db-roles.ts` leaves the application role unable to write the table. An
 * application that could author a custody change could authorize one, which is the thing the two named approvers are for.
 */
const router = Router({ caseSensitive: true });
router.get('/custody', authenticate, requireRoles(['owner', 'admin']), ...validateCustody, controller.custody);

export default router;
