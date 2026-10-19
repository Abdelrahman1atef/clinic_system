import { Router } from 'express';
import { listAuditLogs, listEntityLogs, listUserLogs } from './audit.controller';
import { validateListAuditLogs, validateEntityLogs, validateUserLogs } from './audit.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router({ caseSensitive: true });

router.use(authenticate);

// Spec §17 rules 1 & 3: read-only, Owner/Admin only (§20 "Audit Logs — Read").
router.get('/', requirePermission('audit_logs', 'read'), validateListAuditLogs, validateRequest, listAuditLogs);
router.get('/entity/:type/:id', requirePermission('audit_logs', 'read'), validateEntityLogs, validateRequest, listEntityLogs);
router.get('/user/:id', requirePermission('audit_logs', 'read'), validateUserLogs, validateRequest, listUserLogs);

export default router;
