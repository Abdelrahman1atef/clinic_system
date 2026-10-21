import { Router } from 'express';
import * as controller from './tenant-host.controller';
import { validateHostQuery, validateSlugParam } from './tenant-host.validator';
import { validateRequest } from '../../middleware/validate.middleware';

/** 034 (MVP v1.30 §25 L13): the clinic addresses' public reads, mounted on the public router (`src/public.router.ts`). */
const router = Router({ caseSensitive: true });
router.get('/tenant-host', validateHostQuery, validateRequest, controller.describe);
router.get('/tenant-logo/:slug', validateSlugParam, validateRequest, controller.logo);

export default router;
