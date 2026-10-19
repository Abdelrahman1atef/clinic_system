import { Router } from 'express';
import './perio.timeline';
import './perio.summary';
import './perio.history';
import './perio.readings';
import './perio.follow-up';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './perio.controller';
import {
  validateAssessment, validateCopyLayers, validateExamId, validatePatientExams, validateSaveTooth, validateStartExam, validateUndoCopy,
  validateUpdateExam,
} from './perio.validator';

/**
 * Spec §10 (v1.12) Periodontal Charting endpoints — two routers mounted in `app.ts` with literal prefixes:
 * `patientPerioRoutes` -> `/patients/:patientId/perio-exams` (before `/patients`) and
 * `perioRoutes` -> `/perio-exams`. Every route is `authenticate` + `requirePermission('perio_chart', …)` +
 * validator + `validateRequest`, responding through `successResponse`/`createdResponse` only.
 */
export const patientPerioRoutes = Router({ mergeParams: true, caseSensitive: true });
patientPerioRoutes.use(authenticate);
patientPerioRoutes.get('/', requirePermission('perio_chart', 'read'), validatePatientExams, validateRequest, c.listForPatient);
patientPerioRoutes.post('/', requirePermission('perio_chart', 'write'), validateStartExam, validateRequest, c.start);

/**
 * 021 US12 (FR-083, research R23) — `/patients/:patientId/perio-history`, mounted in `app.ts` with its own
 * literal prefix (same pattern as `patientPerioRoutes`): every completed exam, oldest first, for the graph/
 * history/comparison views.
 */
export const patientPerioHistoryRoutes = Router({ mergeParams: true, caseSensitive: true });
patientPerioHistoryRoutes.use(authenticate);
patientPerioHistoryRoutes.get('/', requirePermission('perio_chart', 'read'), validatePatientExams, validateRequest, c.getHistory);

export const perioRoutes = Router({ caseSensitive: true });
perioRoutes.use(authenticate);
perioRoutes.get('/:id', requirePermission('perio_chart', 'read'), validateExamId, validateRequest, c.getOne);
perioRoutes.put('/:id', requirePermission('perio_chart', 'write'), validateUpdateExam, validateRequest, c.updateHeader);
perioRoutes.put('/:id/teeth/:toothNumber', requirePermission('perio_chart', 'write'), validateSaveTooth, validateRequest, c.saveTooth);
perioRoutes.post('/:id/complete', requirePermission('perio_chart', 'write'), validateExamId, validateRequest, c.complete);
perioRoutes.post('/:id/reopen', requirePermission('perio_chart', 'reopen'), validateExamId, validateRequest, c.reopen);
// 021 US10 (FR-067, R21): copy chosen layers from a completed exam into this draft; DELETE undoes still-copied values.
perioRoutes.post('/:id/copy', requirePermission('perio_chart', 'write'), validateCopyLayers, validateRequest, c.copy);
perioRoutes.delete('/:id/copy', requirePermission('perio_chart', 'write'), validateUndoCopy, validateRequest, c.undoCopy);
perioRoutes.delete('/:id', requirePermission('perio_chart', 'write'), validateExamId, validateRequest, c.remove);
// 021 US11 (FR-071-078, R22): suggested/confirmed 2018 classification + recall interval of a completed exam.
perioRoutes.get('/:id/assessment', requirePermission('perio_chart', 'read'), validateExamId, validateRequest, c.getAssessment);
perioRoutes.put('/:id/assessment', requirePermission('perio_chart', 'write'), validateAssessment, validateRequest, c.updateAssessment);
