import { Router } from 'express';
import './encounter.timeline';
import './encounter.summary';
import './encounter.history';
import './encounter.alerts';
import * as c from './encounter.controller';
import {
  validateCancelEncounter, validateCreateEncounter, validateDiagnosis, validateDiagnosisId, validateDiagnosisUpdate,
  validateEncounterId, validateListEncounters, validateProcedure, validateProcedureUpdate, validateUpdateEncounter, validateUpdateFollowUp,
} from './encounter.validator';
import { validateProcedureDental } from '../dental/dental.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

// Spec §9 endpoints, guarded per the §20 Encounters rows.
const encounters = Router();
encounters.use(authenticate);

encounters.get('/', requirePermission('encounters', 'read'), validateListEncounters, validateRequest, c.listEncounters);
encounters.post('/', requirePermission('encounters', 'create'), validateCreateEncounter, validateRequest, c.createEncounter);
encounters.get('/:id', requirePermission('encounters', 'read'), validateEncounterId, validateRequest, c.getEncounter);
encounters.put('/:id', requirePermission('encounters', 'update'), validateUpdateEncounter, validateRequest, c.updateEncounter);
// 021 research R11 (MVP v1.16 §9 rule 20): the follow-up stays editable after completion.
encounters.put('/:id/follow-up', requirePermission('encounters', 'update'), validateUpdateFollowUp, validateRequest, c.updateFollowUp);
encounters.post('/:id/complete', requirePermission('encounters', 'update'), validateEncounterId, validateRequest, c.completeEncounter);
encounters.post('/:id/cancel', requirePermission('encounters', 'update'), validateCancelEncounter, validateRequest, c.cancelEncounter);
encounters.post('/:id/reopen', requirePermission('encounters', 'update'), validateEncounterId, validateRequest, c.reopenEncounter);

encounters.post('/:id/diagnoses', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), [...validateEncounterId, ...validateDiagnosis], validateRequest, c.addDiagnosis);
encounters.get('/:id/diagnoses', requirePermission('encounters', 'read'), validateEncounterId, validateRequest, c.listDiagnoses);
encounters.post('/:id/procedures', requirePermission('encounters', 'update'), [...validateEncounterId, ...validateProcedure, ...validateProcedureDental], validateRequest, c.addProcedure);
encounters.get('/:id/procedures', requirePermission('encounters', 'read'), validateEncounterId, validateRequest, c.listProcedures);

export default encounters;

export const diagnosisRoutes = (() => {
  const router = Router();
  router.use(authenticate);
  router.put('/:id', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), validateDiagnosisUpdate, validateRequest, c.updateDiagnosis);
  router.delete('/:id', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), validateDiagnosisId, validateRequest, c.removeDiagnosis);
  return router;
})();

export const procedureRoutes = (() => {
  const router = Router();
  router.use(authenticate);
  router.put('/:id', requirePermission('encounters', 'update'), [...validateProcedureUpdate, ...validateProcedureDental], validateRequest, c.updateProcedure);
  return router;
})();
