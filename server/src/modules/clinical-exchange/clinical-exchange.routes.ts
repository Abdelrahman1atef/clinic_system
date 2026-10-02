import { Router } from 'express';
import { createReportEvent } from './clinical-exchange.controller';
import { validateReportEvent } from './clinical-exchange.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/report-events (spec §16, contracts/endpoints.md). US14 adds the export/import
 * routes to this same `clinical-exchange` module.
 */
const router = Router();
router.use(authenticate);
router.post('/', validateReportEvent, validateRequest, createReportEvent);

export default router;
