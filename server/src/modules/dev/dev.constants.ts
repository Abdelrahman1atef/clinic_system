/**
 * Development-only tooling (owner request 2026-10-07: one-click sign-in per user on the login screen). Nothing in
 * this module may ever answer outside a developer's machine, so the mount guard below is the single gate and is
 * deliberately side-effect free (tests/dev/quick-login-guard.test.ts replays it).
 */

/** Where the dev routes live when mounted: `GET /quick-login/users`, `POST /quick-login`. */
export const DEV_ROUTE_PREFIX = '/api/v1/dev';

export interface DevRouteConfig {
  /** The *explicit* NODE_ENV (`process.env.NODE_ENV`), not env.ts's defaulted value: an unset NODE_ENV never counts. */
  NODE_ENV: string | undefined;
  /** env.DEV_QUICK_LOGIN. */
  DEV_QUICK_LOGIN: boolean;
}

/** True only for `DEV_QUICK_LOGIN=true` together with `NODE_ENV=development` — never test, production or unset. */
export const isQuickLoginEnabled = (config: DevRouteConfig): boolean =>
  config.DEV_QUICK_LOGIN === true && config.NODE_ENV === 'development';

/** Feature 055: the dev clock's own switch — the same double guard as the quick login, with its own flag. */
export interface DevClockConfig {
  NODE_ENV: string | undefined;
  /** env.DEV_TIME_TRAVEL. */
  DEV_TIME_TRAVEL: boolean;
}

export const isDevClockEnabled = (config: DevClockConfig): boolean => config.DEV_TIME_TRAVEL === true && config.NODE_ENV === 'development';

/** Redis key holding the offset in milliseconds (no TTL — the shift survives an API restart until Reset). */
export const DEV_CLOCK_REDIS_KEY = 'dev:clock:offset_ms';
