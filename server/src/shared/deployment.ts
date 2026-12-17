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
 * Owner decision, 2026-12-17 (issue #108): the automated sweep that deletes rows runs against the **test database only**. A database counts as
 * one when its name ends in `_test`, the naming the harness already enforces (`tests/setup/env.ts` refuses any other), so the check follows the
 * same fact the test environment does rather than a label a shell can forget to set.
 */
export const isTestDatabaseUrl = (url: string | undefined): boolean => {
  if (!url) return false;
  try {
    const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, '')).split('?')[0];
    return name.endsWith('_test');
  } catch {
    return false;
  }
};

/**
 * True when every database the tool's clients reach is a **local** test database - the bypass client too, since the delete paths write through
 * it. A name ending in `_test` alone is not enough: `staging.example.com/clinic_staging_test` has that shape, and the harness that defines what a
 * test database is enforces both facts (`tests/setup/env.ts`: a `_test` name AND the loopback test port).
 */
export const allDatabasesAreTestDatabases = (config: { DATABASE_URL?: string; DATABASE_BYPASS_URL?: string } = env): boolean =>
  connectedDatabaseUrls(config).every((url) => isTestDatabaseUrl(url) && isLocalDatabaseUrl(url));

/**
 * The guard for every automated delete path: refuses, with the reason, unless every database it reaches is a test database. A warning is ignored
 * on the evening someone is trying to get a demo working; a refusal that names the decision is the version that holds.
 */
export const assertTestDatabaseOnly = (commandName: string): void => {
  if (allDatabasesAreTestDatabases()) return;
  logger.error('Command refused: the automated delete path runs against the test database only', { command: commandName });
  process.stderr.write(
    `${commandName}: refused. This command deletes rows automatically, and the decision recorded on 2026-12-17 (issue #108) is that the\n` +
      `${commandName}: automated sweep runs against the test database only - a database whose name ends in _test.\n` +
      `${commandName}: Point DATABASE_URL (and DATABASE_BYPASS_URL, if set) at the test database, or run the command without its delete step.\n`,
  );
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
