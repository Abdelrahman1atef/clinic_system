import { Router } from 'express';
import './treatment-plan.hooks';
import './treatment-plan.timeline';
import { authenticate } from '../../middleware/auth.middleware';

/**
 * Spec §11 endpoints (research R1) — four routers mounted in `app.ts` with literal prefixes:
 * `planRoutes` -> `/treatment-plans`, `phaseRoutes` -> `/treatment-phases`,
 * `plannedProcedureRoutes` -> `/planned-procedures`, `patientPlanRoutes` -> `/patients/:patientId/treatment-plans`.
 * Endpoints are added incrementally as each user story lands (T023 onward); every route will be
 * `authenticate` + `requirePermission('treatment_plans', 'read'|'write')` + validator + `validateRequest`,
 * responding through `successResponse`/`createdResponse` only.
 */
export const planRoutes = Router();
planRoutes.use(authenticate);

export const phaseRoutes = Router();
phaseRoutes.use(authenticate);

export const plannedProcedureRoutes = Router();
plannedProcedureRoutes.use(authenticate);

export const patientPlanRoutes = Router({ mergeParams: true });
patientPlanRoutes.use(authenticate);
