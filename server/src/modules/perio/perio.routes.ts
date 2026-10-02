import { Router } from 'express';
import './perio.timeline';
import './perio.summary';
import './perio.history';
import './perio.readings';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './perio.controller';
import {
  validateExamId, validatePatientExams, validateSaveTooth, validateStartExam, validateUpdateExam,
} from './perio.validator';

/**
 * Spec §10 (v1.12) Periodontal Charting endpoints — two routers mounted in `app.ts` with literal prefixes:
 * `patientPerioRoutes` -> `/patients/:patientId/perio-exams` (before `/patients`) and
 * `perioRoutes` -> `/perio-exams`. Every route is `authenticate` + `requirePermission('perio_chart', …)` +
 * validator + `validateRequest`, responding through `successResponse`/`createdResponse` only.
 */
export const patientPerioRoutes = Router({ mergeParams: true });
patientPerioRoutes.use(authenticate);
patientPerioRoutes.get('/', requirePermission('perio_chart', 'read'), validatePatientExams, validateRequest, c.listForPatient);
patientPerioRoutes.post('/', requirePermission('perio_chart', 'write'), validateStartExam, validateRequest, c.start);

export const perioRoutes = Router();
perioRoutes.use(authenticate);
perioRoutes.get('/:id', requirePermission('perio_chart', 'read'), validateExamId, validateRequest, c.getOne);
perioRoutes.put('/:id', requirePermission('perio_chart', 'write'), validateUpdateExam, validateRequest, c.updateHeader);
perioRoutes.put('/:id/teeth/:toothNumber', requirePermission('perio_chart', 'write'), validateSaveTooth, validateRequest, c.saveTooth);
perioRoutes.post('/:id/complete', requirePermission('perio_chart', 'write'), validateExamId, validateRequest, c.complete);
perioRoutes.post('/:id/reopen', requirePermission('perio_chart', 'reopen'), validateExamId, validateRequest, c.reopen);
perioRoutes.delete('/:id', requirePermission('perio_chart', 'write'), validateExamId, validateRequest, c.remove);
