import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './prescription.controller';
import * as v from './prescription.validator';
// 053 (MVP v1.51 §28): the module's seams register themselves when its routes load (clinical hooks, patient timeline; phase 1b:
// the hub's summary key `prescriptions` and the Today board's `prescriptions_ready`).
import './prescription.hooks';
import './prescription.timeline';
import './prescription.summary';
import './prescription.today';

/**
 * 053 (MVP v1.51 §28.3) — three routers mounted in `app.ts`: `/encounters/:encounterId/prescriptions` (before `/encounters`),
 * `/patients/:patientId/prescriptions` (before `/patients`) and `/prescriptions`. Prescriptions Read / Write; the module gate
 * (§25 P32–P33) answers through the same grants (reads stay, writes 403 when not entitled). Phase 1b: `GET /prescriptions/:id` is
 * open to Prescriptions Print too (the Receptionist — today's issued ones of her branches, RX16) and an issued prescription is sent
 * to the patient with Prescriptions Print and Messages Send (RX17).
 */
const read = requirePermission('prescriptions', 'read');
const write = requirePermission('prescriptions', 'write');
const readOrPrint = requireAnyPermission(['prescriptions', 'read'], ['prescriptions', 'print']);
const printAndSend = requirePermissions(['prescriptions', 'print'], ['messages', 'send']);

export const encounterPrescriptionRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterPrescriptionRoutes.use(authenticate);
encounterPrescriptionRoutes.get('/', read, v.validateEncounterId, validateRequest, c.listForEncounter);
encounterPrescriptionRoutes.post('/', write, v.validateCreate, validateRequest, c.createDraft);

export const patientPrescriptionRoutes = Router({ mergeParams: true, caseSensitive: true });
patientPrescriptionRoutes.use(authenticate);
patientPrescriptionRoutes.get('/', read, v.validatePatientId, validateRequest, c.listForPatient);

export const prescriptionRoutes = Router({ caseSensitive: true });
prescriptionRoutes.use(authenticate);
prescriptionRoutes.get('/:id', readOrPrint, v.validateId, validateRequest, c.getOne);
prescriptionRoutes.put('/:id', write, v.validateUpdate, validateRequest, c.updateDraft);
prescriptionRoutes.delete('/:id', write, v.validateId, validateRequest, c.discardDraft);
prescriptionRoutes.post('/:id/issue', write, v.validateIssue, validateRequest, c.issue);
prescriptionRoutes.post('/:id/cancel', write, v.validateReason, validateRequest, c.cancel);
prescriptionRoutes.post('/:id/correct', write, v.validateReason, validateRequest, c.correct);
prescriptionRoutes.post('/:id/send/preview', printAndSend, v.validateSend, validateRequest, c.sendPreview);
prescriptionRoutes.post('/:id/send', printAndSend, v.validateSend, validateRequest, c.send);
