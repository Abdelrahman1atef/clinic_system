import { Router } from 'express';
import * as controller from './platform-health.controller';
import { validateQueueName } from './platform-health.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticatePlatform, type PlatformRequest } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';

/** 027 US10 (MVP v1.22 §25 P27): system health and a retry of failed background jobs. */
const router = Router({ caseSensitive: true });

/** 029 (FR-027): at most 5 drills per operator per 10 minutes. */
const drillLimit = rateLimit({ bucket: 'log-drill', limit: 5, windowSeconds: 600, key: (req) => (req as PlatformRequest).platformAdmin?.id ?? 'unknown', failOpen: false });

router.get('/health', authenticatePlatform, requirePlatformPermission('health:read'), controller.overview);
router.post('/queues/:name/retry-failed', authenticatePlatform, requirePlatformPermission('queues:retry'), validateQueueName, validateRequest, controller.retryFailed);
router.post('/health/log-drill', authenticatePlatform, requirePlatformPermission('health:drill'), requireStepUp, drillLimit, controller.logDrill);

export default router;
