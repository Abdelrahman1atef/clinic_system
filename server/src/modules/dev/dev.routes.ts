import { Router, type Express, type NextFunction, type Request, type Response } from 'express';
import { errorResponse } from '../../utils/response';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { validateRequest } from '../../middleware/validate.middleware';
import { deleteClock, getClock, listQuickLoginUsers, putClock, platformQuickAdmin, platformQuickLogin, quickLogin, skipFactorSetup } from './dev.controller';
import { requireSameSiteRequest } from '../../middleware/security.middleware';
import { validateDevClock, validateQuickLogin, validateSkipFactorSetup } from './dev.validator';
import { DEV_ROUTE_PREFIX, isDevClockEnabled, isQuickLoginEnabled, type DevClockConfig, type DevRouteConfig } from './dev.constants';

/** What app.ts passes by default: the explicit NODE_ENV (env.ts's 'development' fallback never counts) and the flag. */
const runtimeConfig = (): DevRouteConfig => ({ NODE_ENV: process.env.NODE_ENV, DEV_QUICK_LOGIN: env.DEV_QUICK_LOGIN });

/** The dev server listens on every interface; a password-less sign-in must still never answer another machine on the LAN. */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
export const loopbackOnly = (req: Request, res: Response, next: NextFunction) => {
  // Owner request 2026-11-24: the hosted dev stage (Render) opts in to every address with DEV_QUICK_LOGIN_ANY_ADDRESS.
  if (env.DEV_QUICK_LOGIN_ANY_ADDRESS || LOOPBACK.has(req.socket.remoteAddress ?? '')) return next();
  return errorResponse(res, 404, 'errors.route_not_found');
};

const buildRouter = () => {
  const router = Router({ caseSensitive: true });
  router.use(loopbackOnly);
  // No authentication by design — this is the sign-in itself. Never mounted outside development (see below).
  router.get('/quick-login/users', listQuickLoginUsers);
  router.post('/quick-login', validateQuickLogin, validateRequest, quickLogin);
  // Owner request 2026-10-24: *Skip for now* on the authenticator set-up step — same gate, same loopback rule.
  router.post('/skip-factor-setup', validateSkipFactorSetup, validateRequest, skipFactorSetup);
  // The operator console's own one-click sign-in (027 T104): same gate, same loopback rule.
  router.get('/platform-quick-login', platformQuickAdmin);
  router.post('/platform-quick-login', platformQuickLogin);
  return router;
};

/**
 * Mounts the development-only routes on `app` when — and only when — `isQuickLoginEnabled(config)`: DEV_QUICK_LOGIN
 * is true *and* NODE_ENV is explicitly `development`. Under test or production nothing is mounted, so the URLs fall
 * through to the 404 handler. Returns whether it mounted.
 */
export const mountDevRoutes = (app: Express, config: DevRouteConfig = runtimeConfig()): boolean => {
  if (!isQuickLoginEnabled(config)) {
    if (config.DEV_QUICK_LOGIN && config.NODE_ENV !== 'test') {
      logger.warn('DEV_QUICK_LOGIN is set but ignored (NODE_ENV is not development)', { node_env: config.NODE_ENV ?? 'unset' });
    }
    return false;
  }
  logger.warn('DEV_QUICK_LOGIN is ON: signs anyone in WITHOUT a password — development only, never on a shared or production server', {
    route: `${DEV_ROUTE_PREFIX}/quick-login`,
  });
  app.use(DEV_ROUTE_PREFIX, buildRouter());
  return true;
};

const clockConfig = (): DevClockConfig => ({ NODE_ENV: process.env.NODE_ENV, DEV_TIME_TRAVEL: env.DEV_TIME_TRAVEL });

/**
 * Feature 055: the dev clock routes (`/api/v1/dev/clock`), mounted only for DEV_TIME_TRAVEL=true *and* an explicit
 * NODE_ENV=development. Loopback only and same-site only; no authentication (development tooling, like the quick login).
 */
export const mountDevClockRoutes = (app: Express, config: DevClockConfig = clockConfig()): boolean => {
  if (!isDevClockEnabled(config)) {
    if (config.DEV_TIME_TRAVEL && config.NODE_ENV !== 'test') {
      logger.warn('DEV_TIME_TRAVEL is set but ignored (NODE_ENV is not development)', { node_env: config.NODE_ENV ?? 'unset' });
    }
    return false;
  }
  const router = Router({ caseSensitive: true });
  router.use(loopbackOnly, requireSameSiteRequest);
  router.get('/', getClock);
  router.put('/', validateDevClock, validateRequest, putClock);
  router.delete('/', deleteClock);
  logger.warn('DEV_TIME_TRAVEL is ON: the API clock can be moved — development only', { route: `${DEV_ROUTE_PREFIX}/clock` });
  app.use(`${DEV_ROUTE_PREFIX}/clock`, router);
  return true;
};
