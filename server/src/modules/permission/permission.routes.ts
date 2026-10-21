import { Router } from 'express';
import { listPermissions } from './permission.controller';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

router.get('/', requirePermission('roles', 'read'), listPermissions);

export default router;
