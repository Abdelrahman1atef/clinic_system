import { Router } from 'express';
import { authenticate, AuthRequest } from '../../middleware/auth.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { validateReportClientError } from './client-error.validator';
import { reportClientError } from './client-error.controller';
import { CLIENT_ERROR_RATE_LIMIT, CLIENT_ERROR_RATE_WINDOW_SECONDS } from './client-error.constants';

/**
 * Mounted at /api/v1/client-errors (026, D7, FR-020, contracts/endpoints.md *Client error reports*): JWT required,
 * 20 reports per minute per user — the ceiling fails open (best-effort reporting must never itself become a cause
 * of an outage), never audited (`client-errors` is not an audit registry resource).
 */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.post(
  '/',
  rateLimit({
    bucket: 'client-errors',
    limit: CLIENT_ERROR_RATE_LIMIT,
    windowSeconds: CLIENT_ERROR_RATE_WINDOW_SECONDS,
    key: (req) => (req as AuthRequest).user!.id,
    failOpen: true,
  }),
  validateReportClientError,
  validateRequestWith(422),
  reportClientError
);

export default router;
