import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './microbiology.controller';
import { validateCreateSample, validatePatientId, validateSampleId, validateUpdateSample } from './microbiology.validator';

/**
 * MVP §10 rule P23 (v1.16, US15, FR-096) — two routers mounted in `app.ts`:
 * `patientMicrobiologyRoutes` -> `/patients/:patientId/microbiology-samples` (before `/patients`) and
 * `microbiologyRoutes` -> `/microbiology-samples`. `microbiology:read` / `microbiology:write`.
 */
export const patientMicrobiologyRoutes = Router({ mergeParams: true, caseSensitive: true });
patientMicrobiologyRoutes.use(authenticate);
patientMicrobiologyRoutes.get('/', requirePermission('microbiology', 'read'), validatePatientId, validateRequest, c.listForPatient);
patientMicrobiologyRoutes.post('/', requirePermission('microbiology', 'write'), validateCreateSample, validateRequest, c.createSample);

export const microbiologyRoutes = Router({ caseSensitive: true });
microbiologyRoutes.use(authenticate);
microbiologyRoutes.get('/:id', requirePermission('microbiology', 'read'), validateSampleId, validateRequest, c.getSample);
microbiologyRoutes.put('/:id', requirePermission('microbiology', 'write'), validateUpdateSample, validateRequest, c.updateSample);
microbiologyRoutes.delete('/:id', requirePermission('microbiology', 'write'), validateSampleId, validateRequest, c.deleteSample);
