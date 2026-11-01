import express, { Router } from 'express';
import { publicReadLimit } from './middleware/public.middleware';
import cors from 'cors';
import i18next, { i18nMiddleware } from './config/i18n';
import { env } from './config/env';
import { accessLog } from './middleware/access-log.middleware';
import { issueChallenge } from './shared/pow';
import { successResponse } from './utils/response';
import publicRoutes from './modules/public/public.routes';
import signupRoutes from './modules/signup/signup.routes';
import siteEventRoutes from './modules/site-event/site-event.routes';
import { invitationAcceptRoutes } from './modules/user/user.routes';
import tenantHostRoutes from './modules/tenant-host/tenant-host.routes';
import { isTenantOrigin } from './shared/tenant-hosts';

/**
 * 031 (MVP v1.26 §26 G14–G26, research R6): `/api/public` — the public site's and the sign-up pages' API. Outside both
 * realms: no token, no session, no audit middleware (lead events and service audit records instead). Mounted in app.ts
 * before the app's credentialed CORS policy, with its own: the public site's and the app's origins, never credentials.
 * Every write passes the bot check and the address limit (`middleware/public.middleware.ts`); writes carrying a contact
 * also pass a contact limit. Answers never echo submitted data (G17).
 */
const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};

const allowedOrigins = () => [originOf(env.PUBLIC_SITE_URL), originOf(env.CLIENT_URL)];

const router = Router({ caseSensitive: true });

// 034 (§25 L15): a clinic address reads its own branding and accepts invitations too.
router.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins().includes(origin)) return callback(null, true);
      isTenantOrigin(origin).then((allowed) => callback(null, allowed), () => callback(null, false));
    },
    credentials: false,
  }),
);
router.use(publicReadLimit);
router.use(i18nMiddleware.handle(i18next));
router.use(express.json({ limit: '32kb' }));
router.use(accessLog);

router.get('/challenge', (_req, res) => successResponse(res, issueChallenge()));
router.use(publicRoutes);
router.use(signupRoutes);
router.use(siteEventRoutes);
router.use(invitationAcceptRoutes);
router.use(tenantHostRoutes);

export default router;
