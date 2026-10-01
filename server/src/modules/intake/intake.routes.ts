import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';

/**
 * Spec §9 (v1.15) visit intake endpoints — two routers mounted in `app.ts` with literal prefixes, each before its
 * parent's router (020 research R3):
 * `appointmentIntakeRoutes` -> `/appointments/:appointmentId/intake` and
 * `encounterIntakeRoutes` -> `/encounters/:encounterId/intake`.
 * The appointment and encounter modules never import this module; it imports their services.
 */
export const appointmentIntakeRoutes = Router({ mergeParams: true });
appointmentIntakeRoutes.use(authenticate);

export const encounterIntakeRoutes = Router({ mergeParams: true });
encounterIntakeRoutes.use(authenticate);
