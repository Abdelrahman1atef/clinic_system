import { Router } from 'express';
import './encounter.timeline';
import './encounter.summary';
import './encounter.history';
import './encounter.alerts';
import './encounter.visit-category';
import * as c from './encounter.controller';
import {
  validateCancelEncounter, validateCreateEncounter, validateDiagnosis, validateDiagnosisId, validateDiagnosisUpdate, validateDismissSuggestion,
  validateEncounterId, validateListEncounters, validateProcedure, validateProcedureUpdate, validateClassifyVisit, validateSetCase, validateSetTreatmentPlan, validateUpdateEncounter, validateUpdateFollowUp,
  validateVisitCategory, validateReopen, validateComplete, validateRemoveProcedure
} from './encounter.validator';
import { validateProcedureDental } from '../dental/dental.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

// Spec §9 endpoints, guarded per the §20 Encounters rows.
//
// Owner 2026-12-31 (recorded here because this is where the grant is checked): starting a visit is **not** the reception
// desk's job. Any member holding `encounters:create` may register one, whoever they are, and the visit records who did
// (`Encounter.created_by`, written from the authenticated actor in `encounter.service.createEncounter` and kept in the
// audit trail). The care-episode assignment row may still read `responsible_receptionist_id = null` — that is a fact about
// a desk handover nobody needed, never a fault to be chased. Do not reintroduce a "missing responsible person" state or a
// prompt to resolve it on the back of it: the visit screen carried one until this date and the owner had it removed.
const encounters = Router({ caseSensitive: true });
encounters.use(authenticate);

encounters.get('/', requirePermission('encounters', 'read'), validateListEncounters, validateRequest, c.listEncounters);
encounters.post('/', requirePermission('encounters', 'create'), validateCreateEncounter, validateRequest, c.createEncounter);
encounters.get('/:id', requirePermission('encounters', 'read'), validateEncounterId, validateRequest, c.getEncounter);
encounters.put('/:id', requirePermission('encounters', 'update'), validateUpdateEncounter, validateRequest, c.updateEncounter);
// 021 research R11 (MVP v1.16 §9 rule 20): the follow-up stays editable after completion.
encounters.put('/:id/follow-up', requirePermission('encounters', 'update'), validateUpdateFollowUp, validateRequest, c.updateFollowUp);
// 021 research R35 (MVP v1.16 §9 rule 24): Treatment finished — Encounters Update with its scope.
encounters.put('/:id/classification', requirePermission('encounters', 'update'), validateClassifyVisit, validateRequest, c.classifyVisit);
encounters.put('/:id/treatment-plan', requirePermission('encounters', 'update'), validateSetTreatmentPlan, validateRequest, c.setTreatmentPlan);
encounters.put('/:id/case', requirePermission('encounters', 'update'), validateSetCase, validateRequest, c.setCase);
// 021 research R12 (MVP v1.16 §9 rule 22, §20 v1.16 note): chart-derived suggestions — reading needs Encounters Read and
// Dental Chart Read; dismissing needs the grant that writes the suggested finding's kind (checked per kind in the service).
encounters.get('/:id/finding-suggestions', requirePermissions(['encounters', 'read'], ['dental_chart', 'read']), validateEncounterId, validateRequest, c.listFindingSuggestions);
encounters.post(
  '/:id/finding-suggestions/dismiss',
  requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']),
  validateDismissSuggestion,
  validateRequest,
  c.dismissFindingSuggestion,
);
// #538: the completion takes an optional reason for closing a visit with nothing recorded.
encounters.post('/:id/complete', requirePermission('encounters', 'update'), validateComplete, validateRequest, c.completeEncounter);
encounters.post('/:id/cancel', requirePermission('encounters', 'update'), validateCancelEncounter, validateRequest, c.cancelEncounter);
encounters.post('/:id/reopen', requirePermission('encounters', 'update'), validateEncounterId, validateReopen, validateRequest, c.reopenEncounter);

encounters.post('/:id/diagnoses', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), [...validateEncounterId, ...validateDiagnosis], validateRequest, c.addDiagnosis);
encounters.get('/:id/diagnoses', requirePermission('encounters', 'read'), validateEncounterId, validateRequest, c.listDiagnoses);
encounters.post('/:id/procedures', requirePermission('encounters', 'update'), [...validateEncounterId, ...validateProcedure, ...validateProcedureDental], validateRequest, c.addProcedure);
encounters.get('/:id/procedures', requirePermission('encounters', 'read'), validateEncounterId, validateRequest, c.listProcedures);

export default encounters;

export const diagnosisRoutes = (() => {
  const router = Router({ caseSensitive: true });
  router.use(authenticate);
  router.put('/:id', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), validateDiagnosisUpdate, validateRequest, c.updateDiagnosis);
  router.delete('/:id', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), validateDiagnosisId, validateRequest, c.removeDiagnosis);
  return router;
})();

/**
 * 021 research R35 (MVP v1.16 §8 rule 20, §9 rule 23): `GET /appointments/visit-category`, mounted in `app.ts` with
 * its literal prefix before the appointments router — the appointment module never imports this one.
 */
export const appointmentVisitCategoryRoutes = (() => {
  const router = Router({ caseSensitive: true });
  router.use(authenticate);
  router.get('/', requirePermission('appointments', 'read'), validateVisitCategory, validateRequest, c.visitCategory);
  return router;
})();

export const procedureRoutes = (() => {
  const router = Router({ caseSensitive: true });
  router.use(authenticate);
  router.put('/:id', requirePermission('encounters', 'update'), [...validateProcedureUpdate, ...validateProcedureDental], validateRequest, c.updateProcedure);
  router.post('/:id/remove', requirePermission('encounters', 'update'), validateRemoveProcedure, validateRequest, c.removeProcedure);
  return router;
})();
