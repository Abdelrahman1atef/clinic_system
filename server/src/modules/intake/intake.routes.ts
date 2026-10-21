import { Router } from 'express';
import './intake.summary';
import './intake.today';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './intake.controller';
import { validateAppointmentIntake, validateEncounterIntake, validateSaveAppointmentIntake, validateSaveEncounterIntake } from './intake.validator';

/**
 * Spec §9 (v1.15) visit intake endpoints — two routers mounted in `app.ts` with literal prefixes, each before its
 * parent's router (020 research R3):
 * `appointmentIntakeRoutes` -> `/appointments/:appointmentId/intake` and
 * `encounterIntakeRoutes` -> `/encounters/:encounterId/intake`.
 * The appointment and encounter modules never import this module; it imports their services.
 */
export const appointmentIntakeRoutes = Router({ mergeParams: true, caseSensitive: true });
appointmentIntakeRoutes.use(authenticate);

// Reading needs Appointments Read together with *Record intake* or Encounters Read (rule 18). The appointment guard
// runs last so that `req.permission` carries the appointment scope the controller narrows by.
appointmentIntakeRoutes.get(
  '/',
  requireAnyPermission(['encounters', 'record_intake'], ['encounters', 'read']),
  requirePermission('appointments', 'read'),
  validateAppointmentIntake,
  validateRequest,
  c.getForAppointment
);
// `req.permission` is the first pair's grant: the appointment scope.
appointmentIntakeRoutes.put(
  '/',
  requirePermissions(['appointments', 'read'], ['encounters', 'record_intake']),
  validateSaveAppointmentIntake,
  validateRequest,
  c.saveForAppointment
);

export const encounterIntakeRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterIntakeRoutes.use(authenticate);

// Both visit routes need Encounters Read: a holder without it (the Receptionist) is refused (FR-008). Which visits
// the caller reaches is resolved by the controller (research R4: the Assistant's in-progress visits of the branch).
encounterIntakeRoutes.get('/', requirePermission('encounters', 'read'), validateEncounterIntake, validateRequest, c.getForEncounter);
encounterIntakeRoutes.put(
  '/',
  requirePermissions(['encounters', 'read'], ['encounters', 'record_intake']),
  validateSaveEncounterIntake,
  validateRequest,
  c.saveForEncounter
);
