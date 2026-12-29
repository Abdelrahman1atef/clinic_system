import { execSync } from 'child_process';

/**
 * 079 (#1088): the migration `globalSetup` runs, with an end to it.
 *
 * `prisma migrate deploy` takes PostgreSQL's **migration advisory lock** and, when another session holds it, waits on it silently - no line printed, no
 * progress, nothing to read in a log. Jest never times out `globalSetup`, so a held lock produced a CI job that could neither pass nor fail: two shards on
 * master's `CI main` sat in the jest step for over two hours with no output at all.
 *
 * So the wait gets two ends, at two levels. PostgreSQL is told `lock_timeout` and `statement_timeout` through `PGOPTIONS`, so a lock it cannot take or a
 * statement that never finishes comes back as an error naming the timeout rather than as silence; and the process itself has a wall-clock deadline, so a
 * client wedged below SQL - a socket that never answers, a prompt nobody sees - is killed instead of inherited.
 *
 * Both are generous rather than tight. The point is not to make a slow migration fail; it is that a migration which cannot proceed ends with a sentence
 * that says which lock it was waiting on. Nothing here may turn a red into a hang, and nothing here may turn a working migrate into a red.
 */

/** How long PostgreSQL may wait for a table lock before it gives up. */
export const MIGRATE_LOCK_TIMEOUT_MS = 30_000;

/** How long one statement may run. Generous: a migration statement slower than this in a test database is a finding, not a schedule. */
export const MIGRATE_STATEMENT_TIMEOUT_MS = 300_000;

/** The wall-clock deadline around the whole call, below the CI job's own budget so the failure is ours and not the runner's. */
export const MIGRATE_DEADLINE_MS = 600_000;

export const MIGRATE_COMMAND = 'npx prisma migrate deploy';

/**
 * The environment the migration runs in: the test database under all three names the CLI reads, and the two PostgreSQL timeouts appended to whatever
 * `PGOPTIONS` the caller already had - a suite that needs a setting of its own keeps it.
 */
export const migrateEnv = (databaseUrl: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const timeouts = `-c lock_timeout=${MIGRATE_LOCK_TIMEOUT_MS} -c statement_timeout=${MIGRATE_STATEMENT_TIMEOUT_MS}`;
  return {
    ...base,
    TEST_DATABASE_URL: databaseUrl,
    DATABASE_URL: databaseUrl,
    DATABASE_MIGRATION_URL: databaseUrl,
    PGOPTIONS: `${(base.PGOPTIONS ?? '').trim()} ${timeouts}`.trim(),
  };
};

export interface MigrateOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Overridable so a case can watch the deadline fire without waiting ten minutes for it. */
  deadlineMs?: number;
  /** Overridable for the same reason: a case needs a command that hangs on purpose. */
  command?: string;
}

/**
 * Runs the migration and refuses to wait forever. On any failure the error names the advisory lock, says what ended the wait, and repeats the two
 * timeouts that were in force - a hang that becomes a red with a message is the whole point of this file.
 */
export const runMigrate = ({ cwd, env, deadlineMs = MIGRATE_DEADLINE_MS, command = MIGRATE_COMMAND }: MigrateOptions): void => {
  try {
    execSync(command, { cwd, env, stdio: 'inherit', timeout: deadlineMs, killSignal: 'SIGKILL' });
  } catch (error) {
    const failure = error as { killed?: boolean; signal?: string | null; status?: number | null; message?: string };
    const killed = failure.killed === true || failure.signal != null;
    const ended = killed
      ? `it was still running after ${deadlineMs} ms and was killed`
      : `it exited ${failure.status ?? 'without a status'}`;
    throw new Error(
      `the test database could not be migrated: ${ended}. \`prisma migrate deploy\` takes PostgreSQL's migration advisory lock and waits on it ` +
        `silently, so this is the wait that never ends unless something gives it one. PostgreSQL was told lock_timeout=${MIGRATE_LOCK_TIMEOUT_MS} ms ` +
        `and statement_timeout=${MIGRATE_STATEMENT_TIMEOUT_MS} ms through PGOPTIONS, and the process had a ${deadlineMs} ms deadline. If another ` +
        `migration holds the lock, wait for it to finish or terminate that session - do not re-run into it. (${failure.message ?? 'no message'})`
    );
  }
};
