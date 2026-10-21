import { Router } from 'express';
import './announcement.alerts';
import * as controller from './announcement.controller';
import { validateAnnouncementId, validateCreateAnnouncement, validateListAnnouncements, validateUpdateAnnouncement } from './announcement.validator';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { authenticate } from '../../middleware/auth.middleware';

/**
 * 028 US14 (contracts/platform-api.md *Announcements*): the console's list, create, edit and end - all behind
 * `announcements:write` (platform owners and support). Validation answers 422, as the contract names. The clinic app's
 * *Dismiss* is the second router, mounted at /api/v1/announcements for any signed-in user.
 */
const router = Router({ caseSensitive: true });
const invalid = validateRequestWith(422);
const write = [authenticatePlatform, requirePlatformPermission('announcements:write')];

router.get('/announcements', ...write, validateListAnnouncements, invalid, controller.list);
router.post('/announcements', ...write, validateCreateAnnouncement, invalid, controller.create);
router.patch('/announcements/:id', ...write, validateUpdateAnnouncement, invalid, controller.update);
router.post('/announcements/:id/end', ...write, validateAnnouncementId, invalid, controller.end);

export default router;

/** Mounted at /api/v1/announcements (clinic app). */
export const clinicAnnouncementRoutes = Router({ caseSensitive: true });
clinicAnnouncementRoutes.use(authenticate);
clinicAnnouncementRoutes.post('/:id/dismiss', validateAnnouncementId, validateRequestWith(400), controller.dismiss);
