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

/** The destructive tools' second guard: exits unless `DATABASE_URL` is local (see `isLocalDatabaseUrl`). */
export const assertLocalDatabase = (commandName: string): void => {
  if (isLocalDatabaseUrl(env.DATABASE_URL)) return;
  logger.error('Command refused: the database is not on this machine', { command: commandName });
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
