import { Router } from 'express';
import * as controller from './channel.controller';
import { validateChannelParams, validateConnectWhatsApp, validateDisableChannel, validatePlatformDefault, validateSaveChannel } from './channel.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequest, validateRequestWith } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { uuidParam } from '../../shared/validation';

/**
 * 027 (contracts/platform-api.md *Channels*, MVP v1.22 §25 P3–P4): the operator's per-tenant channel settings, mounted
 * by the platform router at the root — credentials are write-only, every answer carries a hint instead.
 */
export const platformChannelRoutes = Router({ caseSensitive: true });

platformChannelRoutes.get('/tenants/:id/channels', authenticatePlatform, requirePlatformPermission('tenants:read'), uuidParam('id'), validateRequest, controller.list);
platformChannelRoutes.put('/tenants/:id/channels/:channel', authenticatePlatform, requirePlatformPermission('channels:write'), requireStepUp, validateSaveChannel, validateRequest, controller.save);
// 044 (MVP v1.42 §25 P23; audit MSG-01): the address and verify token of a manually connected number — to the operator who connects it.
platformChannelRoutes.get('/tenants/:id/channels/:channel/webhook', authenticatePlatform, requirePlatformPermission('channels:write'), requireStepUp, validateChannelParams, validateRequest, controller.whatsappWebhook);
platformChannelRoutes.post('/tenants/:id/channels/:channel/verify', authenticatePlatform, requirePlatformPermission('channels:verify'), validateChannelParams, validateRequest, controller.verify);
platformChannelRoutes.post('/tenants/:id/channels/:channel/disable', authenticatePlatform, requirePlatformPermission('channels:write'), requireStepUp, validateDisableChannel, validateRequest, controller.disable);
platformChannelRoutes.post('/tenants/:id/channels/:channel/platform-default', authenticatePlatform, requirePlatformPermission('channels:write'), requireStepUp, validatePlatformDefault, validateRequest, controller.platformDefault);

/**
 * Mounted at /api/v1/communication/channels: the clinic's own view (status, sender, last error — never a credential)
 * and WhatsApp Embedded Signup. Message Templates Write (Owner, Admin), like the rest of the communication settings.
 */
const router = Router({ caseSensitive: true });
const validate422 = validateRequestWith(422);

router.use(authenticate);
router.get('/', requirePermission('message_templates', 'write'), controller.clinicChannels);
router.post('/whatsapp/connect', requirePermission('message_templates', 'write'), validateConnectWhatsApp, validate422, controller.connectWhatsApp);

export default router;
