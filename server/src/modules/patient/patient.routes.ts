import { Router } from 'express';
import * as patientController from './patient.controller';
import { validateCreatePatient, validateUpdatePatient, validateSearchPatient } from './patient.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

// All patient routes require authentication
router.use(authenticate);

router.get('/search', 
  validateSearchPatient, 
  validateRequest, 
  requirePermission('patients', 'read'), 
  patientController.searchPatients
);

router.post('/', 
  validateCreatePatient, 
  validateRequest, 
  requirePermission('patients', 'create'), 
  patientController.createPatient
);

router.get('/', 
  requirePermission('patients', 'read'), 
  patientController.getPatients
);

router.get('/:id', 
  requirePermission('patients', 'read'), 
  patientController.getPatientById
);

router.put('/:id', 
  validateUpdatePatient, 
  validateRequest, 
  requirePermission('patients', 'update'), 
  patientController.updatePatient
);

router.delete('/:id', 
  requirePermission('patients', 'delete'), 
  patientController.deletePatient
);

export default router;
