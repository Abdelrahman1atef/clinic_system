import { Router } from 'express';
import './patient.coverage.sources';
import * as patientController from './patient.controller';
import {
  validateCreatePatient, validateUpdatePatient, validateSearchPatient, validateListPatients, validatePatientId, validateDuplicates,
  validateTimeline, validatePatientAppointments, validateAdvancedSearch, validateToothHistory, validatePhotoUpload,
} from './patient.validator';
import { validateSaveCoverage } from './patient.coverage.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest, validateRequestWith } from '../../middleware/validate.middleware';
import { uploadImage } from '../../shared/images';

const router = Router({ caseSensitive: true });

router.use(authenticate);

// Spec §7 endpoints, guarded per the §20 Patients rows.
router.get('/search', requirePermission('patients', 'read'), validateSearchPatient, validateRequest, patientController.searchPatients);
router.post('/search', requirePermission('patients', 'read'), validateAdvancedSearch, validateRequest, patientController.advancedSearch);
router.get('/duplicates', requirePermission('patients', 'read'), validateDuplicates, validateRequest, patientController.findDuplicates);
router.get('/tags', requirePermission('patients', 'read'), patientController.listTags);
router.post('/', requirePermission('patients', 'create'), validateCreatePatient, validateRequest, patientController.createPatient);
router.get('/', requirePermission('patients', 'read'), validateListPatients, validateRequest, patientController.getPatients);
router.get('/:id/timeline', requirePermission('patients', 'read'), validateTimeline, validateRequest, patientController.getTimeline);
// 021 US1 (MVP v1.16 §7 rule 8): the hub's header and Overview; each part is filtered by the caller's own grants.
router.get('/:id/summary', requirePermission('patients', 'read'), validatePatientId, validateRequest, patientController.getSummary);
// 021 US2 (MVP v1.16 §7 rule 10): one tooth's history; each kind is filtered by the caller's own grants. 422 for a
// number that is not a stored tooth (contracts/endpoints.md).
router.get(
  '/:id/teeth/:toothNumber/history',
  requirePermission('dental_chart', 'read'),
  validateToothHistory,
  validateRequestWith(422),
  patientController.getToothHistory,
);
// v1.29 (audit 2026-10-19, AUD-20): the patient's appointment list needs Appointments Read too (an Accountant has none).
router.get('/:id/appointments', requirePermissions(['patients', 'read'], ['appointments', 'read']), validatePatientAppointments, validateRequest, patientController.getPatientAppointments);
// 022 US5: /:id/balance and /:id/outstanding moved to billing (Invoices Read), mounted before this router.
// 021 US19 (MVP v1.16 §7 rule 13): the file type and coverage — read with Patients Read, recorded with Patients Update;
// the save is audited by the coverage service (registry `selfAudited`).
router.get('/:id/coverage', requirePermission('patients', 'read'), validatePatientId, validateRequest, patientController.getCoverage);
router.put('/:id/coverage', requirePermission('patients', 'update'), validateSaveCoverage, validateRequest, patientController.saveCoverage);
router.get('/:id/coverages', requirePermission('patients', 'read'), validatePatientId, validateRequest, patientController.getCoverageHistory);
// 021 US18 (MVP v1.16 §7 rule 12, §20 v1.16 note): the patient's photo — uploaded with Patients Update (audited as an
// update of the patient), read with Patients Read; never a document.
router.post('/:id/photo', requirePermission('patients', 'update'), uploadImage, validatePhotoUpload, validateRequest, patientController.uploadPhoto);
router.get('/:id/photo', requirePermission('patients', 'read'), validatePatientId, validateRequest, patientController.getPhoto);
router.get('/:id', requirePermission('patients', 'read'), validatePatientId, validateRequest, patientController.getPatientById);
router.put('/:id', requirePermission('patients', 'update'), validateUpdatePatient, validateRequest, patientController.updatePatient);
router.delete('/:id', requirePermission('patients', 'delete'), validatePatientId, validateRequest, patientController.deletePatient);

export default router;
