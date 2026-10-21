import { Router } from 'express';
import * as controller from './site-event.controller';
import { validateEvents } from './site-event.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { publicEventsLimit } from '../../middleware/public.middleware';

/** 031 (MVP v1.26 §26 G20): the public site's privacy-first statistics, mounted on the public router (`src/public.router.ts`). */
const router = Router({ caseSensitive: true });

router.post('/events', publicEventsLimit, validateEvents, validateRequest, controller.record);

export default router;
