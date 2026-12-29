import { spawnSync } from 'child_process';
import { Client } from 'pg';

/**
 * 079 (#1088): the migration `globalSetup` runs, with a deadline around the whole call, and a failure that says which end it met.
 *
 * **What this bounds, and what it does not.** `execSync` with no timeout meant a `prisma migrate deploy` that stopped making progress held a CI job open
 * with no red and no green. The deadline below bounds the whole call. It does **not** add a PostgreSQL-level timeout: nothing here sets `lock_timeout` or
 * `statement_timeout`, and `PGOPTIONS` is not read by Prisma's engine, so a claim that "PostgreSQL was told" would be false. The engine also bounds its
 * **own** advisory lock - it gives up after ten seconds with "Timed out trying to acquire a postgres advisory lock" - so a held migration lock reds in ten
 * seconds on its own; what nothing bounds is the rest of the work, and that is what the deadline is for.
 *
 * This is a guard, not the repair of an incident. No held lock and no hung migration has been observed in this repository's CI.
 *
 * **The message reports what it established, not what it guessed.** Five things can end this call and they need five different responses: the process
 * deadline (the call stopped making progress), the engine's own advisory-lock bound (somebody holds the migration lock), a lock timeout PostgreSQL raised
 * itself, a statement timeout PostgreSQL raised itself, or the migration failing for a reason of its own. Attributing all five to "the lock" would be the
 * same defect as an exit code inherited from a child: a report that states a cause it never checked.
 *
 * **Diagnostics are redacted before they are quoted, and the guarantee is narrow.** The child's stderr is the useful half of a failure and the dangerous
 * half: `prisma` prints the connection string it was given, and in CI that string carries the owner password. So stderr - and only stderr - is written
 * through and quoted after every `://...@` userinfo segment and every `name = value` whose name looks like a credential has been replaced, and only up to a
 * bounded length. **stdout is inherited and not redacted**, because streaming the migration's own progress matters more than filtering it; and a credential
 * that arrives with nothing naming it, outside a URL, is not caught. Those are the two boundaries, and they are stated rather than implied.
 */

/** The wall-clock deadline around the whole call, below the CI job's own budget so the failure is ours and not the runner's. */
export const MIGRATE_DEADLINE_MS = 600_000;

export const MIGRATE_COMMAND = 'npx prisma migrate deploy';

/** The engine's own bound on the migration advisory lock, quoted in the message because it is what ends a held lock - not our deadline. */
export const ENGINE_ADVISORY_LOCK_TIMEOUT_SECONDS = 10;

/** What ended the migration. Five outcomes, five responses, and the message says which one it is. */
export type MigrateFailure = 'deadline' | 'advisory-lock' | 'lock-timeout' | 'statement-timeout' | 'failed';

/**
 * Which of the five ended it. `killed` comes from the process itself (the deadline or a signal); the rest are sentences somebody else wrote - the engine's
 * advisory-lock message, or PostgreSQL's own two cancellations - and anything else is the migration failing on its own terms.
 */
export const classify = (stderr: string, killed: boolean): MigrateFailure => {
  if (killed) return 'deadline';
  if (/Timed out trying to acquire a postgres advisory lock|migrate-advisory-locking/i.test(stderr)) return 'advisory-lock';
  if (/canceling statement due to lock timeout|\b55P03\b/i.test(stderr)) return 'lock-timeout';
  if (/canceling statement due to statement timeout|\b57014\b/i.test(stderr)) return 'statement-timeout';
  return 'failed';
};

/**
 * Text that is safe to quote: no `://user:pass@`, no `password = ...`, and a bounded length. A diagnostic that leaks the credential it was diagnosing is
 * the same disclosure one layer up, in a log this time.
 */
export const redact = (text: string, limit = 4000): string => {
  const stripped = text
    // Everything between `://` and the last `@` in the same whitespace-delimited token. The earlier version stopped at the first `/` or `@`, which left the
    // tail of a password whose own characters were delimiters sitting in the log - `://app:s3cr3t/p@ss@host` came out as `://<redacted>@ss@host`.
    .replace(/:\/\/[^\s]*@/g, '://<redacted>@')
    .replace(/((?:password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key)\s*[=:]\s*)\S+/gi, '$1<redacted>');
  return stripped.length > limit ? `${stripped.slice(0, limit)}... (${stripped.length - limit} characters cut)` : stripped;
};

/**
 * The environment the migration runs in: the test database under all three names the CLI reads, and whatever else the caller had. Deliberately no
 * `PGOPTIONS`: Prisma's engine does not read it, so writing timeouts there would be a claim nobody checks.
 */
export const migrateEnv = (databaseUrl: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => ({
  ...base,
  TEST_DATABASE_URL: databaseUrl,
  DATABASE_URL: databaseUrl,
  DATABASE_MIGRATION_URL: databaseUrl,
});

/**
 * Who is holding a lock the migration would need: the sessions granted an advisory lock or a lock on `_prisma_migrations`. An operator told "somebody holds
 * the lock" still has to go and find out who; naming the session is the difference between a diagnostic and a riddle. Identifiers only, never a value.
 */
export const describeLockHolders = async (databaseUrl: string): Promise<string[]> => {
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000, application_name: 'qualification-migrate-diagnostics' });
  await client.connect();
  try {
    const { rows } = await client.query<{ pid: number; usename: string; application_name: string; locktype: string; mode: string; held: string }>(`
      SELECT l.pid,
             coalesce(a.usename, 'unknown') AS usename,
             coalesce(a.application_name, '') AS application_name,
             l.locktype,
             l.mode,
             coalesce(to_char(now() - a.query_start, 'HH24:MI:SS'), 'unknown') AS held
        FROM pg_locks l
        LEFT JOIN pg_stat_activity a ON a.pid = l.pid
       WHERE l.granted
         AND l.pid <> pg_backend_pid()
         AND (l.locktype = 'advisory' OR l.relation = to_regclass('_prisma_migrations'))
       ORDER BY l.pid`);
    return rows.map(
      (row) =>
        `session ${row.pid} (role ${row.usename}${row.application_name === '' ? '' : `, application "${row.application_name}"`}) holds ${
          row.locktype === 'advisory' ? 'an advisory lock' : `a lock on _prisma_migrations in mode ${row.mode}`
        }, query running ${row.held}`
    );
  } finally {
    await client.end();
  }
};

export interface MigrateOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Overridable so a case can watch the deadline fire without waiting ten minutes for it. */
  deadlineMs?: number;
  /** Overridable for the same reason: a case needs a command that hangs on purpose. */
  command?: string;
  /** The database the diagnostics read from - the same one the migration targets. */
  databaseUrl: string;
}

const describe = (failure: MigrateFailure, deadlineMs: number, holders: string[]): string => {
  const who = holders.length > 0 ? ` ${holders.join('; ')}` : '';
  if (failure === 'deadline') {
    return (
      `it was still running after ${deadlineMs} ms and was killed - the deadline bounds the whole call, and this is what a client that stops making ` +
      `progress looks like.${who}`
    );
  }
  if (failure === 'advisory-lock') {
    return (
      `the engine gave up acquiring PostgreSQL's migration advisory lock after its own ${ENGINE_ADVISORY_LOCK_TIMEOUT_SECONDS}-second bound. That bound ` +
      `is the engine's, not this file's: a held migration lock reds in ${ENGINE_ADVISORY_LOCK_TIMEOUT_SECONDS} seconds without help.${who}`
    );
  }
  if (failure === 'lock-timeout') {
    return `PostgreSQL cancelled it after waiting for a lock (lock_timeout, SQLSTATE 55P03).${who}`;
  }
  if (failure === 'statement-timeout') {
    return 'PostgreSQL cancelled one statement after it ran too long (statement_timeout, SQLSTATE 57014). That is a slow statement, not a lock.';
  }
  return 'it exited with a failure of its own - not a lock timeout, not a statement timeout, not the deadline.';
};

/**
 * Runs the migration and refuses to wait forever. On any failure the error names which of the five ends it met, says what this file actually bounds, quotes
 * the redacted stderr, and - when a lock is what stopped it - names the sessions holding one.
 */
export const runMigrate = async ({ cwd, env, deadlineMs = MIGRATE_DEADLINE_MS, command = MIGRATE_COMMAND, databaseUrl }: MigrateOptions): Promise<void> => {
  const result = spawnSync(command, {
    shell: true,
    cwd,
    env,
    stdio: ['ignore', 'inherit', 'pipe'],
    encoding: 'utf8',
    timeout: deadlineMs,
    killSignal: 'SIGKILL',
  });
  const stderr = typeof result.stderr === 'string' ? result.stderr : '';
  if (stderr !== '') process.stderr.write(redact(stderr));
  // The status decides first, and only then the words. A warning about a timeout in stderr does not turn a migration that exited 0 into a failure - that
  // would be a message deciding what happened instead of the result deciding it, which is the exit-code defect backwards.
  if (result.status === 0) return;
  // The deadline's own marker: spawnSync sets `code` on the error it raises when it killed the child at its timeout. Not `result.signal != null`: a child
  // killed by SIGSEGV or the OOM killer would then be reported as the deadline.
  const killed = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  const failure = classify(stderr, killed);

  const wantsHolders = failure === 'deadline' || failure === 'advisory-lock' || failure === 'lock-timeout';
  const holders = wantsHolders
    ? await describeLockHolders(databaseUrl).catch((error) => [`the sessions holding a lock could not be read: ${redact(String(error))}`])
    : [];
  const quoted = stderr.trim() === '' ? '' : `\nWhat the migration itself said, with credentials removed:\n${redact(stderr)}`;
  throw new Error(
    `the test database could not be migrated: ${describe(failure, deadlineMs, holders)} ` +
      `This file adds one bound and only one: a ${deadlineMs} ms deadline around the process. It sets no PostgreSQL-level timeout - \`PGOPTIONS\` is not ` +
      `read by Prisma's engine, so none is claimed - and the engine bounds its own advisory lock at ${ENGINE_ADVISORY_LOCK_TIMEOUT_SECONDS} seconds. ` +
      `If a session holds a lock, wait for it to finish or terminate that session - do not re-run into it.${quoted}`
  );
};
