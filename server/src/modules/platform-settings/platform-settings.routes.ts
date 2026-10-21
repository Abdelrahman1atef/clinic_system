import { Router } from 'express';
import * as controller from './platform-settings.controller';
import { validateSettings } from './platform-settings.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';

/** 028 US10 (MVP v1.23 section 25 P54): `GET` / `PUT /platform/settings` - platform owners only; a change needs a fresh code. */
const router = Router({ caseSensitive: true });

router.get('/settings', authenticatePlatform, requirePlatformPermission('settings:write'), controller.get);
router.put('/settings', authenticatePlatform, requirePlatformPermission('settings:write'), requireStepUp, validateSettings, validateRequest, controller.update);

export default router;
