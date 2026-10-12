import { Router } from 'express';
import * as controller from './platform-health.controller';
import { validateQueueName } from './platform-health.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';

/** 027 US10 (MVP v1.22 §25 P27): system health and a retry of failed background jobs. */
const router = Router();

router.get('/health', authenticatePlatform, requirePlatformPermission('health:read'), controller.overview);
router.post('/queues/:name/retry-failed', authenticatePlatform, requirePlatformPermission('queues:retry'), validateQueueName, validateRequest, controller.retryFailed);

export default router;
