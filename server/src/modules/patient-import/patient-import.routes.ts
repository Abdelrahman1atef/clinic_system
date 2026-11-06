import express, { Router } from 'express';
import { authenticate, AuthRequest } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import * as c from './patient-import.controller';
import { validateApply, validateImportId, validateListImports, validatePreview, validateRows } from './patient-import.validator';
import { IMPORT_PREVIEW_RATE_LIMIT, IMPORT_PREVIEW_RATE_WINDOW_SECONDS } from './patient-import.constants';

/**
 * Mounted at /api/v1/patient-imports (026 US5, D21, FR-043, contracts/endpoints.md *Patient imports*): Patients Import
 * (Owner, Admin only) previews, lists, reads, applies, discards and undoes a spreadsheet import. Every write is
 * recorded by the service itself (`patient_import` is never in the audit registry — see `audit.registry.ts`), so the
 * route is mounted ahead of the generic audit middleware having anything to say about it.
 */
const validate422 = validateRequestWith(422);
const holders = requirePermission('patients', 'import');

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.use(holders);
router.use(express.json({ limit: '8mb' }));
router.get('/', holders, validateListImports, validate422, c.list);
router.post(
  '/',
  holders,
  rateLimit({ bucket: 'import-preview', limit: IMPORT_PREVIEW_RATE_LIMIT, windowSeconds: IMPORT_PREVIEW_RATE_WINDOW_SECONDS, key: (req) => (req as AuthRequest).user!.id, failOpen: false }),
  validatePreview,
  validate422,
  c.preview
);
router.get('/:id', holders, validateImportId, validate422, c.get);
router.get('/:id/rows', holders, validateRows, validate422, c.rows);
router.post('/:id/apply', holders, validateApply, validate422, c.apply);
router.post('/:id/discard', holders, validateImportId, validate422, c.discard);
router.post('/:id/undo', holders, validateImportId, validate422, c.undo);

export default router;
