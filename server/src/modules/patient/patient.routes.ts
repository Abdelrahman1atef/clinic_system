import { Router } from 'express';
import * as patientController from './patient.controller';
import {
  validateCreatePatient, validateUpdatePatient, validateSearchPatient, validateListPatients, validatePatientId,
} from './patient.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

router.get('/search', validateSearchPatient, validateRequest, requirePermission('patients', 'read'), patientController.searchPatients);
router.post('/', validateCreatePatient, validateRequest, requirePermission('patients', 'create'), patientController.createPatient);
router.get('/', validateListPatients, validateRequest, requirePermission('patients', 'read'), patientController.getPatients);
router.get('/:id', validatePatientId, validateRequest, requirePermission('patients', 'read'), patientController.getPatientById);
router.put('/:id', validateUpdatePatient, validateRequest, requirePermission('patients', 'update'), patientController.updatePatient);
router.delete('/:id', validatePatientId, validateRequest, requirePermission('patients', 'delete'), patientController.deletePatient);

export default router;
