import { readClinicContent } from '../../middleware/role.middleware';
import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import * as c from './visit-document.controller';
import * as v from './visit-document.validator';
// v1.63.14 (MVP §29): the module's seams register themselves when its routes load (the patient timeline).
import './visit-document.timeline';

/** Field errors answer 422 on clinic routes. */
const validate422 = validateRequestWith(422);

/**
 * v1.63.14 (MVP §29.3, §20 *Visit documents*) - routers mounted in `app.ts`: `/encounters/:encounterId/visit-documents` and `/encounters/:encounterId/detailed-report` (before
 * `/encounters`), `/patients/:patientId/visit-documents` (before `/patients`), `/visit-documents` and `/visit-document-templates`. The module is essential (`core.encounters`).
 */
const read = requirePermission('visit_documents', 'read');
const write = requirePermission('visit_documents', 'write');
const print = requirePermission('visit_documents', 'print');
const readOrPrint = requireAnyPermission(['visit_documents', 'read'], ['visit_documents', 'print']);
const wording = requirePermission('visit_documents', 'wording');
const confirm = requirePermission('visit_documents', 'confirm');

export const encounterVisitDocumentRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterVisitDocumentRoutes.use(authenticate);
encounterVisitDocumentRoutes.get('/', read, v.validateEncounterId, validate422, c.listForEncounter);
encounterVisitDocumentRoutes.post('/', write, v.validateIssue, validate422, c.issue);
encounterVisitDocumentRoutes.get('/review-notice', print, v.validateEncounterId, validate422, c.reviewNotice);

export const encounterDetailedReportRoutes = Router({ mergeParams: true, caseSensitive: true });
encounterDetailedReportRoutes.use(authenticate);
encounterDetailedReportRoutes.get('/', requirePermission('encounters', 'read'), v.validateEncounterId, validate422, c.detailedReport);

export const patientVisitDocumentRoutes = Router({ mergeParams: true, caseSensitive: true });
patientVisitDocumentRoutes.use(authenticate);
patientVisitDocumentRoutes.get('/', read, v.validatePatientId, validate422, c.listForPatient);

export const visitDocumentRoutes = Router({ caseSensitive: true });
visitDocumentRoutes.use(authenticate);
visitDocumentRoutes.get('/:id', readOrPrint, v.validateId, validate422, c.getOne);
visitDocumentRoutes.post('/:id/cancel', write, v.validateReason, validate422, c.cancel);
visitDocumentRoutes.post('/:id/correct', write, v.validateReason, validate422, c.correct);

export const visitDocumentTemplateRoutes = Router({ caseSensitive: true });
visitDocumentTemplateRoutes.use(authenticate);
visitDocumentTemplateRoutes.get('/', readClinicContent, c.listTemplates);
visitDocumentTemplateRoutes.get('/medical-rest-recommendation/catalog', readClinicContent, c.listMedicalRestTemplates);
visitDocumentTemplateRoutes.put('/medical-rest-recommendation/selection', confirm, v.validateRestTemplateSelection, validate422, c.selectMedicalRestTemplate);
visitDocumentTemplateRoutes.put('/:kind', wording, v.validateTemplate, validate422, c.updateTemplate);
visitDocumentTemplateRoutes.post('/:kind/confirm', confirm, v.validateKind, validate422, c.confirmTemplate);
