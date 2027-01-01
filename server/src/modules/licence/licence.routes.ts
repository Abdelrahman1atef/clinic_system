import { Router } from 'express';

import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { clientIp } from '../../shared/request-meta';
import * as controller from './licence.controller';
import { validateImport } from './licence.validator';

/**
 * 079: this installation's licence.
 *
 * Mounted in every profile rather than only on a desktop install: a hosted installation answers "this installation carries no licence" from the same
 * route, which is a true statement about it and a screen that can render it, where a 404 would be a route that exists on one profile and not another.
 *
 * The import is rate-limited per address: it is a settings-level write that parses a file, and an Owner's session is a thing people leave open on a
 * clinic's front desk.
 */
const importLimit = rateLimit({ bucket: 'licence-import', limit: 20, windowSeconds: 60 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false, messageKey: 'errors.too_many_requests' });

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('organization', 'write'), controller.state);
router.post('/import', requirePermission('organization', 'write'), importLimit, validateImport, validateRequest, controller.importFile);

export default router;
