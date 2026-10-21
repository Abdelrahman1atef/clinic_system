import { Router } from 'express';
import * as controller from './tenant-export.controller';
import { validateExportId, validateToken } from './tenant-export.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/tenant-exports (034, MVP v1.30 §25 L1–L4, §20 Tenant Data *Export* — Owner only). The download
 * route comes before `authenticate`: its single-use token, minted for a signed-in Owner a moment earlier, is the only
 * credential (a browser download cannot carry the in-memory access token). Requests and download links stay open while
 * the clinic is suspended or cancelled (config/tenant-status.ts); writes are recorded by the export service.
 */
const router = Router({ caseSensitive: true });
router.get('/download/:token', validateToken, validateRequest, controller.download);
router.use(authenticate);
router.get('/', requirePermission('tenant_data', 'export'), controller.list);
router.post('/', requirePermission('tenant_data', 'export'), controller.request);
router.post('/:id/download-link', requirePermission('tenant_data', 'export'), validateExportId, validateRequest, controller.downloadLink);

export default router;
