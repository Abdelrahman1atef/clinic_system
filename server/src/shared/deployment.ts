import { env } from '../config/env';
import { logger } from '../config/logger';

/** True only when this process is a production deployment (R10, D6, D18, D20). */
export const isProductionDeployment = (): boolean => env.APP_ENV === 'production';

/**
 * C1-15 (finish plan B3): whether a database URL points at this machine. A destructive development tool (the one that truncates every
 * clinic's records) runs only against such a database - `APP_ENV` alone is a label a shell can forget to set.
 */
export const isLocalDatabaseUrl = (url: string | undefined): boolean => {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
  } catch {
    return false;
  }
};

/**
 * The databases a development tool's clients connect to: the application client (`DATABASE_URL`) and the audited bypass client
 * (`DATABASE_BYPASS_URL`, which the dev data tools write through; without one it falls back to `DATABASE_URL`).
 */
export const connectedDatabaseUrls = (config: { DATABASE_URL?: string; DATABASE_BYPASS_URL?: string } = env): (string | undefined)[] => [
  config.DATABASE_URL,
  config.DATABASE_BYPASS_URL ?? config.DATABASE_URL,
];

/** True when every database the tool's clients reach is on this machine (a local application URL beside a remote bypass URL is not). */
export const allDatabasesLocal = (config: { DATABASE_URL?: string; DATABASE_BYPASS_URL?: string } = env): boolean => connectedDatabaseUrls(config).every(isLocalDatabaseUrl);

/**
 * The destructive and data-writing development tools' second guard: exits unless EVERY database they connect to is local (see
 * `isLocalDatabaseUrl`) - the bypass client too, since the tools write through it. The report-demo seed ran on staging before this guard (audit tooling item).
 */
export const assertLocalDatabase = (commandName: string): void => {
  if (allDatabasesLocal()) return;
  logger.error('Command refused: the database is not on this machine', { command: commandName });
  process.exit(1);
};

/**
 * The Render clinic database is a development/test environment (owner instruction, 2026-11-30), but cleanup there
 * still requires an explicit opt-in from the Render controller. Both Prisma clients must point to Render itself;
 * a mixed local/remote setup is never accepted.
 */
export const assertCleanupDatabase = (commandName: string): void => {
  if (allDatabasesLocal()) return;
  const urls = connectedDatabaseUrls();
  const isRenderDatabase = (url: string | undefined): boolean => {
    if (!url) return false;
    try {
      return new URL(url).hostname.toLowerCase().endsWith('.render.com');
    } catch {
      return false;
    }
  };
  if (process.env.ALLOW_RENDER_DATA_CLEANUP === '1' && urls.every(isRenderDatabase)) return;
  logger.error('Command refused: cleanup requires a local database or explicit Render cleanup authorization', { command: commandName });
  process.exit(1);
};

/**
 * 026 (R10, FR-009): the first call of every development-only command (the seed script, the report-demo seed, the
 * performance-data generator, the demo-clinic CLI). Refuses — printing an operator-facing message and exiting the
 * process — when this is a production deployment; a no-op otherwise. `commandName` names the command in the
 * refusal so the operator knows what was blocked.
 */
export const assertNotProduction = (commandName: string): void => {
  if (!isProductionDeployment()) return;
  logger.error('Command refused: APP_ENV=production', { command: commandName });
  process.exit(1);
};
