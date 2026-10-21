import { Router } from 'express';
import * as controller from './public.controller';
import { validateDemoRequest, validateSpecialtyRequest, validateUnsubscribe, validateUnsubscribeQuery } from './public.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { publicAddressLimit, publicContactLimit, requirePow } from '../../middleware/public.middleware';

/** 031 (MVP v1.26 §26 G14–G20): the public site's reads and writes, mounted on the public router (`src/public.router.ts`). */
const router = Router({ caseSensitive: true });

const DAY = 24 * 60 * 60;
/** G16: requests and demos — 5 a day per contact, on top of 20 an hour per address. */
const requestContactLimit = publicContactLimit('public-request-contact', 5, DAY);

router.get('/specialties', controller.specialties);
router.get('/plans', controller.plans);

router.post('/specialty-requests', publicAddressLimit, requirePow, requestContactLimit, validateSpecialtyRequest, validateRequest, controller.specialtyRequest);
router.post('/demo-requests', publicAddressLimit, requirePow, requestContactLimit, validateDemoRequest, validateRequest, controller.demoRequest);

// G19: the link itself is the proof — no bot check; the address limit still applies to the write.
router.get('/unsubscribe', validateUnsubscribeQuery, validateRequest, controller.unsubscribeStatus);
router.post('/unsubscribe', publicAddressLimit, validateUnsubscribe, validateRequest, controller.unsubscribe);

export default router;
