import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import * as c from './segment.controller';
import {
  checkFilters, validateCreateSegment, validateExport, validateGetSegment, validateListSegments, validatePreview, validateSegmentId, validateUpdateSegment,
} from './segment.validator';

/**
 * Mounted at /api/v1/segments (024, MVP v1.19 §14 *Segmentation Amendment*, §20 *Segmentation*): Segmentation Read
 * (Owner, Admin) previews filters, reads the known values, lists and opens the saved segments; Segmentation Write saves,
 * edits and deletes them. Field errors answer 422, as the contract names. The fixed paths (`/preview`, `/options`) are
 * registered before `/:id`. Writes are audited by the middleware (registry `segments`).
 */
const validate422 = validateRequestWith(422);
const readers = requirePermission('segmentation', 'read');
const writers = requirePermission('segmentation', 'write');

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.post('/preview', readers, validatePreview, c.preview);
router.get('/options', readers, c.options);
router.post('/', writers, validateCreateSegment, validate422, checkFilters(true), c.create);
router.get('/', readers, validateListSegments, validate422, c.list);
router.get('/:id', readers, validateGetSegment, validate422, c.get);
router.put('/:id', writers, validateUpdateSegment, validate422, checkFilters(false), c.update);
router.delete('/:id', writers, validateSegmentId, validate422, c.remove);
// Rule 11 (US3): the CSV export — Segmentation Read; recorded by the service as an `export` (registry `selfAudited`).
router.post('/:id/export', readers, validateExport, validate422, c.exportCsv);

export default router;
