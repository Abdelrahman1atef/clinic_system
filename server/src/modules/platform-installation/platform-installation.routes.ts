import { Router } from 'express';
import * as controller from './platform-installation.controller';
import { validateRegister } from './platform-installation.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';

/**
 * T031-03 (079 WP-04): `POST /platform/installations` records which installation hosts which clinic; `GET` reads it back; `DELETE` unregisters.
 *
 * `tenants:create` is the permission, because this is an act on a clinic's identity as a customer of the platform rather than a billing or a
 * support act - the same pair that may create a clinic may record the machine that hosts it. The identifier travels in the body and in the path of
 * the read and the unregister, never in a query: it is not a credential, and a 32-character hex value in a path is not a secret either (SEC-06
 * concerns credentials, and this one cannot be used to authenticate anything).
 */
const router = Router({ caseSensitive: true });

router.post('/installations', authenticatePlatform, requirePlatformPermission('tenants:create'), validateRegister, validateRequest, controller.register);
router.get('/installations/:id', authenticatePlatform, requirePlatformPermission('tenants:read'), controller.view);
router.delete('/installations/:id', authenticatePlatform, requirePlatformPermission('tenants:create'), controller.unregister);

export default router;
