import { Router } from 'express';
import { getConsent, updateConsent } from './consent.controller';
import { validateConsentPatient, validateUpdateConsent } from './consent.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/patients/:id/consent before the patients router (023, MVP v1.18 §13 rule 13, §14, §20): the
 * patient's communication preferences — Patients Read reads them, Patients Update records them. 422 for field errors,
 * as the other 023 routes. The change is audited by the consent service (`patients` registry `selfAudited: consent`).
 */
const validate422 = validateRequestWith(422);

export const patientConsentRoutes = Router({ mergeParams: true, caseSensitive: true });
patientConsentRoutes.use(authenticate);
patientConsentRoutes.get('/', requirePermission('patients', 'read'), validateConsentPatient, validate422, getConsent);
patientConsentRoutes.put('/', requirePermission('patients', 'update'), validateUpdateConsent, validate422, updateConsent);
