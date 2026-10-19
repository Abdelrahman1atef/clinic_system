import { Router } from 'express';
import * as controller from './public.controller';

/** 031 (MVP v1.26 §26 G14–G20): the public site's reads and writes, mounted on the public router (`src/public.router.ts`). */
const router = Router();

router.get('/specialties', controller.specialties);
router.get('/plans', controller.plans);

export default router;
