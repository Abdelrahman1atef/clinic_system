import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { uploadSingle } from '../document/document.upload';
import * as c from './derm.controller';
import * as v from './derm.validator';
// 038 (§27.3 DM3, DM7, DM9): the module's seams register themselves when its routes load.
import './derm.seed';
import './derm.timeline';
import './derm.summary';
import './derm.follow-up';

/**
 * 038 (MVP v1.34 §27.4) — mounted in `app.ts`:
 * `/patients/:patientId/skin`, `/patients/:patientId/lesions`, `/patients/:patientId/photo-consents` (before `/patients`),
 * `/derm-lesions`, `/derm-biopsies`, `/derm-photo-consents`, and `/procedures/:procedureId/derm-settings` (before
 * `/procedures`). `derm_chart:read` / `write` / `observe`; the module gate (§25 P32) answers through the same grants.
 */
const read = requirePermission('derm_chart', 'read');
const write = requirePermission('derm_chart', 'write');
const observe = requirePermission('derm_chart', 'observe');

export const patientSkinRoutes = Router({ mergeParams: true, caseSensitive: true });
patientSkinRoutes.use(authenticate);
patientSkinRoutes.get('/', read, v.validatePatientId, validateRequest, c.skin);

export const patientLesionRoutes = Router({ mergeParams: true, caseSensitive: true });
patientLesionRoutes.use(authenticate);
patientLesionRoutes.post('/', write, v.validateCreateLesion, validateRequest, c.createLesion);

export const patientPhotoConsentRoutes = Router({ mergeParams: true, caseSensitive: true });
patientPhotoConsentRoutes.use(authenticate);
patientPhotoConsentRoutes.get('/', read, v.validatePatientId, validateRequest, c.listConsents);
patientPhotoConsentRoutes.post('/', observe, v.validateConsent, validateRequest, c.createConsent);

export const dermLesionRoutes = Router({ caseSensitive: true });
dermLesionRoutes.use(authenticate);
dermLesionRoutes.get('/:id', read, v.validateLesionId, validateRequest, c.getLesion);
dermLesionRoutes.patch('/:id', write, v.validateUpdateLesion, validateRequest, c.updateLesion);
dermLesionRoutes.delete('/:id', write, v.validateLesionId, validateRequest, c.deleteLesion);
dermLesionRoutes.post('/:id/observations', observe, v.validateObservation, validateRequest, c.addObservation);
// DM6: the documents module's own upload middleware (size and count limits), then the consent and the link.
dermLesionRoutes.post('/:id/photos', requirePermissions(['derm_chart', 'observe'], ['documents', 'upload']), uploadSingle, v.validatePhoto, validateRequest, c.addPhoto);
dermLesionRoutes.delete('/:id/photos/:photoId', write, v.validatePhotoId, validateRequest, c.removePhoto);
dermLesionRoutes.post('/:id/biopsies', write, v.validateBiopsy, validateRequest, c.addBiopsy);

export const dermBiopsyRoutes = Router({ caseSensitive: true });
dermBiopsyRoutes.use(authenticate);
dermBiopsyRoutes.post('/:id/result', write, v.validateResult, validateRequest, c.recordResult);
dermBiopsyRoutes.post('/:id/notified', write, v.validateNotified, validateRequest, c.recordNotified);
dermBiopsyRoutes.post('/:id/cancel', write, v.validateCancel, validateRequest, c.cancelBiopsy);

export const dermConsentRoutes = Router({ caseSensitive: true });
dermConsentRoutes.use(authenticate);
dermConsentRoutes.post('/:id/withdraw', observe, v.validateWithdraw, validateRequest, c.withdrawConsent);

export const procedureDermRoutes = Router({ mergeParams: true, caseSensitive: true });
procedureDermRoutes.use(authenticate);
procedureDermRoutes.get('/', read, v.validateProcedureId, validateRequest, c.getSettings);
procedureDermRoutes.put('/', write, v.validateSettings, validateRequest, c.putSettings);
