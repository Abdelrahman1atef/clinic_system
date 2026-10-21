import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './research.controller';
import { validateSurfaceAreas, validateTwoExamsQuery } from './research.validator';

/**
 * Spec §10/§14 research analytics (v1.16, US15, FR-093-095) — mounted in `app.ts`:
 * `perioExamSurfaceAreaRoutes` -> `/perio-exams/:id/surface-areas` (before `perioRoutes`'s `/:id`), and
 * `researchAnalyticsRoutes` -> `/perio-analytics`. All behind `perio_chart:analyze` (Owner/Admin/Doctor).
 */
export const perioExamSurfaceAreaRoutes = Router({ mergeParams: true, caseSensitive: true });
perioExamSurfaceAreaRoutes.use(authenticate);
perioExamSurfaceAreaRoutes.get('/', requirePermission('perio_chart', 'analyze'), validateSurfaceAreas, validateRequest, c.surfaceAreas);

export const researchAnalyticsRoutes = Router({ caseSensitive: true });
researchAnalyticsRoutes.use(authenticate);
researchAnalyticsRoutes.get('/calibration', requirePermission('perio_chart', 'analyze'), validateTwoExamsQuery, validateRequest, c.calibration);
researchAnalyticsRoutes.get('/change', requirePermission('perio_chart', 'analyze'), validateTwoExamsQuery, validateRequest, c.change);
