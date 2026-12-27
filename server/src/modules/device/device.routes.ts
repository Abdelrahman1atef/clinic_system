import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { clientIp } from '../../shared/request-meta';
import * as controller from './device.controller';
import { validateJoin } from './device.validator';

/**
 * 079 WP-04 T132-01 (multi-device): the machines a clinic admits.
 *
 * `/join` is the one public route here, and deliberately so: the machine that is joining has no session yet - the code it was handed is what says
 * which clinic it is joining. It is rate-limited by address, because a public route that takes a secret is a route somebody will try secrets on.
 * Everything else is the Owner at the host, gated on the clinic's own settings grant.
 */
const joinLimit = rateLimit({ bucket: 'device-join', limit: 10, windowSeconds: 60 * 60, key: (req) => clientIp(req) ?? 'unknown', failOpen: false, messageKey: 'errors.too_many_requests' });

const router = Router({ caseSensitive: true });
// The join route is registered before `authenticate` and takes no session: it is the machine asking to be let in, not a member asking.
router.post('/join', joinLimit, validateJoin, validateRequest, controller.join);
router.use(authenticate);
router.get('/', requirePermission('organization', 'write'), controller.list);

export default router;

/**
 * Minting a code is its own resource, not a sub-path of the machines: a code is what admits a machine, and the audit registry records it as the
 * pairing code it is rather than as a device that does not exist yet.
 */
export const pairingCodeRoutes = Router({ caseSensitive: true });
pairingCodeRoutes.use(authenticate);
pairingCodeRoutes.post('/', requirePermission('organization', 'write'), controller.mint);
