import { Router } from 'express';
import './document.timeline';
import './document.summary';
import './document.history';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './document.controller';
import { validateUpload, validateUpdate, validateList, validatePatientId, validateDocumentId, validateDownload } from './document.validator';
import { uploadSingle } from './document.upload';

/** Research R1 — two routers: `documentRoutes` -> `/documents`, `patientDocumentRoutes` ->
 * `/patients/:patientId/documents` (mounted before `/patients` in app.ts). */
export const documentRoutes = Router({ caseSensitive: true });
documentRoutes.use(authenticate);

documentRoutes.post('/upload', requirePermission('documents', 'upload'), uploadSingle, validateUpload, validateRequest, c.upload);
documentRoutes.get('/:id', requirePermission('documents', 'read'), validateDocumentId, validateRequest, c.getOne);
documentRoutes.get('/:id/download', requirePermission('documents', 'read'), validateDownload, validateRequest, c.download);
documentRoutes.put(
  '/:id',
  requirePermissions(['documents', 'read'], ['documents', 'upload']),
  validateUpdate,
  validateRequest,
  c.update
);
documentRoutes.delete(
  '/:id',
  requirePermissions(['documents', 'read'], ['documents', 'upload']),
  validateDocumentId,
  validateRequest,
  c.archive
);
documentRoutes.post(
  '/:id/restore',
  requirePermissions(['documents', 'read'], ['documents', 'upload']),
  validateDocumentId,
  validateRequest,
  c.restore
);

export const patientDocumentRoutes = Router({ mergeParams: true, caseSensitive: true });
patientDocumentRoutes.use(authenticate);
patientDocumentRoutes.get('/', requirePermission('documents', 'read'), validateList, validateRequest, c.list);
patientDocumentRoutes.get('/tooth-counts', requirePermission('documents', 'read'), validatePatientId, validateRequest, c.toothCounts);
