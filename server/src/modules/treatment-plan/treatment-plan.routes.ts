import { Router } from 'express';
import './treatment-plan.hooks';
import './treatment-plan.timeline';
import './treatment-plan.summary';
import './treatment-plan.history';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './treatment-plan.controller';
import {
  validateAcceptPlan, validateBulkItems, validateCancelPlan, validateCompleteItem, validateCreateItem, validateCreatePhase,
  validateCreatePlan, validateListPlans, validatePatientPlans, validatePlanId, validateUpdateItem,
  validateUpdatePhase, validateUpdatePlan, validateSessionCount,
} from './treatment-plan.validator';
import { uuidParam } from '../../shared/validation';

/**
 * Spec §11 endpoints (research R1) — four routers mounted in `app.ts` with literal prefixes:
 * `planRoutes` -> `/treatment-plans`, `phaseRoutes` -> `/treatment-phases`,
 * `plannedProcedureRoutes` -> `/planned-procedures`, `patientPlanRoutes` -> `/patients/:patientId/treatment-plans`.
 * Endpoints are added incrementally as each user story lands (T023 onward); every route is
 * `authenticate` + `requirePermission('treatment_plans', 'read'|'write')` + validator + `validateRequest`,
 * responding through `successResponse`/`createdResponse` only.
 */
export const planRoutes = Router({ caseSensitive: true });
planRoutes.use(authenticate);

planRoutes.post('/', requirePermission('treatment_plans', 'write'), validateCreatePlan, validateRequest, c.createPlan);
planRoutes.get('/', requirePermission('treatment_plans', 'read'), validateListPlans, validateRequest, c.listPlans);
planRoutes.get('/:id', requirePermission('treatment_plans', 'read'), validatePlanId, validateRequest, c.getPlan);
planRoutes.put('/:id', requirePermission('treatment_plans', 'write'), validateUpdatePlan, validateRequest, c.updatePlan);
planRoutes.put('/:id/sessions', requirePermission('treatment_plans', 'write'), validateSessionCount, validateRequest, c.setSessionCount);
planRoutes.post('/:id/present', requirePermission('treatment_plans', 'write'), validatePlanId, validateRequest, c.presentPlan);
planRoutes.post('/:id/accept', requirePermission('treatment_plans', 'write'), validateAcceptPlan, validateRequest, c.acceptPlan);
planRoutes.post('/:id/cancel', requirePermission('treatment_plans', 'write'), validateCancelPlan, validateRequest, c.cancelPlan);
planRoutes.post('/:id/amend', requirePermission('treatment_plans', 'write'), validatePlanId, validateRequest, c.amendPlan);
planRoutes.post('/:id/phases', requirePermission('treatment_plans', 'write'), validateCreatePhase, validateRequest, c.addPhase);

export const phaseRoutes = Router({ caseSensitive: true });
phaseRoutes.use(authenticate);

phaseRoutes.put('/:id', requirePermission('treatment_plans', 'write'), validateUpdatePhase, validateRequest, c.updatePhase);
phaseRoutes.delete('/:id', requirePermission('treatment_plans', 'write'), uuidParam('id'), validateRequest, c.removePhase);
phaseRoutes.post('/:id/procedures/bulk', requirePermission('treatment_plans', 'write'), validateBulkItems, validateRequest, c.addItemsForTeeth);
phaseRoutes.post('/:id/procedures', requirePermission('treatment_plans', 'write'), validateCreateItem, validateRequest, c.addItem);

export const plannedProcedureRoutes = Router({ caseSensitive: true });
plannedProcedureRoutes.use(authenticate);

plannedProcedureRoutes.put('/:id', requirePermission('treatment_plans', 'write'), validateUpdateItem, validateRequest, c.updateItem);
plannedProcedureRoutes.delete('/:id', requirePermission('treatment_plans', 'write'), uuidParam('id'), validateRequest, c.removeItem);
plannedProcedureRoutes.post('/:id/complete', requirePermission('treatment_plans', 'write'), validateCompleteItem, validateRequest, c.completeItem);

export const patientPlanRoutes = Router({ mergeParams: true, caseSensitive: true });
patientPlanRoutes.use(authenticate);
patientPlanRoutes.get('/', requirePermission('treatment_plans', 'read'), validatePatientPlans, validateRequest, c.listPlansForPatient);
