import { Router } from 'express';
import * as patientController from './patient.controller';
import {
  validateCreatePatient, validateUpdatePatient, validateSearchPatient, validateListPatients, validatePatientId, validateDuplicates,
  validateTimeline, validatePatientAppointments, validateAdvancedSearch,
} from './patient.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

// Spec §7 endpoints, guarded per the §20 Patients rows.
router.get('/search', requirePermission('patients', 'read'), validateSearchPatient, validateRequest, patientController.searchPatients);
router.post('/search', requirePermission('patients', 'read'), validateAdvancedSearch, validateRequest, patientController.advancedSearch);
router.get('/duplicates', requirePermission('patients', 'read'), validateDuplicates, validateRequest, patientController.findDuplicates);
router.post('/', requirePermission('patients', 'create'), validateCreatePatient, validateRequest, patientController.createPatient);
router.get('/', requirePermission('patients', 'read'), validateListPatients, validateRequest, patientController.getPatients);
router.get('/:id/timeline', requirePermission('patients', 'read'), validateTimeline, validateRequest, patientController.getTimeline);
router.get('/:id/appointments', requirePermission('patients', 'read'), validatePatientAppointments, validateRequest, patientController.getPatientAppointments);
router.get('/:id/balance', requirePermission('patients', 'read'), validatePatientId, validateRequest, patientController.getBalance);
router.get('/:id', requirePermission('patients', 'read'), validatePatientId, validateRequest, patientController.getPatientById);
router.put('/:id', requirePermission('patients', 'update'), validateUpdatePatient, validateRequest, patientController.updatePatient);
router.delete('/:id', requirePermission('patients', 'delete'), validatePatientId, validateRequest, patientController.deletePatient);

export default router;
