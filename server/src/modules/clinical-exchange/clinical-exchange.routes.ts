import { Router, type RequestHandler } from 'express';
import * as c from './clinical-exchange.controller';
import {
  validateReportEvent, validatePatientExport, validatePerioExport, validateCohortExport,
  validateImportPatientId, validateImportId, validateApplyImport,
} from './clinical-exchange.validator';
import { BUSINESS_REPORT } from './clinical-exchange.constants';
import { authenticate } from '../../middleware/auth.middleware';
import { validateRequest, validateRequestWith } from '../../middleware/validate.middleware';
import { requireAnyPermission, requireAnyPermissionAllowWhenModuleOff, requirePermission } from '../../middleware/role.middleware';
import { uploadImportFile } from './clinical-exchange.upload';

/**
 * Mounted at /api/v1/report-events (spec §16, contracts/endpoints.md). US14 adds the export/import
 * routes to this same `clinical-exchange` module (FR-088 — FR-092, §20).
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);

/**
 * Field errors: 400 as before for the patient reports; 422 for a business report (025 contracts/endpoints.md
 * `POST /report-events` — extended, like the `/reports` routes).
 */
const validateReportEventRequest: RequestHandler = (req, res, next) =>
  (req.body?.kind === BUSINESS_REPORT ? validateRequestWith(422) : validateRequest)(req, res, next);

router.post('/', validateReportEvent, validateReportEventRequest, c.createReportEvent);

export default router;

/** GET /patients/:id/clinical-export — Owner/Admin (`clinical_data:export`) or a doctor restricted to
 * their own patients and always anonymised (`clinical_data:export_anonymised`, scope own). */
export const patientClinicalExportRoutes = Router({ mergeParams: true, caseSensitive: true });
patientClinicalExportRoutes.use(authenticate);
patientClinicalExportRoutes.get(
  '/',
  requireAnyPermissionAllowWhenModuleOff(['clinical_data', 'export'], ['clinical_data', 'export_anonymised']),
  validatePatientExport,
  validateRequest,
  c.exportPatient
);

/** GET /perio-exams/:id/export — always-anonymised QR payload (FR-090). */
export const perioExportRoutes = Router({ mergeParams: true, caseSensitive: true });
perioExportRoutes.use(authenticate);
perioExportRoutes.get(
  '/',
  requireAnyPermission(['clinical_data', 'export'], ['clinical_data', 'export_anonymised']),
  validatePerioExport,
  validateRequest,
  c.exportPerioQr
);

/** POST /clinical-exports/cohort — Owner/Admin only, always anonymised. */
export const cohortExportRoutes = Router({ caseSensitive: true });
cohortExportRoutes.use(authenticate);
cohortExportRoutes.post(
  '/',
  requirePermission('clinical_data', 'export_cohort'),
  validateCohortExport,
  validateRequest,
  c.exportCohort
);

/** POST /patients/:id/clinical-imports — Owner/Admin only (`clinical_data:import`). */
export const patientClinicalImportRoutes = Router({ mergeParams: true, caseSensitive: true });
patientClinicalImportRoutes.use(authenticate);
patientClinicalImportRoutes.post(
  '/',
  requirePermission('clinical_data', 'import'),
  uploadImportFile,
  validateImportPatientId,
  validateRequest,
  c.previewImport
);

/** POST /clinical-imports/:id/apply | /discard — Owner/Admin only. */
export const clinicalImportActionRoutes = Router({ mergeParams: true, caseSensitive: true });
clinicalImportActionRoutes.use(authenticate);
clinicalImportActionRoutes.post(
  '/apply',
  requirePermission('clinical_data', 'import'),
  validateApplyImport,
  validateRequest,
  c.applyImport
);
clinicalImportActionRoutes.post(
  '/discard',
  requirePermission('clinical_data', 'import'),
  validateImportId,
  validateRequest,
  c.discardImport
);
