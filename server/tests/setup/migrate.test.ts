import path from 'path';

import { Client } from 'pg';

import { ENGINE_ADVISORY_LOCK_TIMEOUT_SECONDS, MIGRATE_DEADLINE_MS, classify, migrateEnv, redact, runMigrate } from './migrate';
import { TEST_DATABASE_URL } from './env';

/**
 * 079 (#1088): the migration has a deadline, and the failure says which end it met.
 *
 * The failure these cases exist for is not a wrong value - it is a run that never finished and never printed. `execSync` with no timeout let a
 * `prisma migrate deploy` that stopped making progress hold a CI job open with no red and no green. That has not happened in this repository's CI; the
 * guard is for the first time it does.
 *
 * Each case is about a different *cause*, because the five need five different responses: the deadline, the engine's own advisory-lock bound, a lock
 * timeout PostgreSQL raised, a statement timeout, and a migration that simply failed. A message that attributed all five to "the lock" would report a
 * cause nobody established.
 *
 * **What these cases deliberately do not claim.** Nothing here sets a PostgreSQL-level timeout: `PGOPTIONS` is not read by Prisma's engine, so the only
 * bound this file adds is the deadline. The engine bounds its **own** advisory lock at ten seconds, which is why the advisory-lock case below reds in about
 * ten seconds without our help - it documents the engine's bound, not ours.
 */

const SERVER_ROOT = path.resolve(__dirname, '../..');

/** A child that hangs on purpose: the deadline has to kill it, not wait for it. */
const HANGS = `${process.execPath} -e "setTimeout(() => {}, 60000)"`;

const run = (overrides: Partial<Parameters<typeof runMigrate>[0]> = {}) =>
  runMigrate({ cwd: SERVER_ROOT, env: process.env, databaseUrl: TEST_DATABASE_URL, ...overrides });

const messageOf = async (work: Promise<void>): Promise<string> =>
  work.then(
    () => 'the migration finished',
    (error: Error) => error.message
  );

describe('the migration globalSetup runs has an end', () => {
  it('kills a migration that outlives its deadline, and says the deadline is what ended it', async () => {
    const started = Date.now();
    await expect(run({ deadlineMs: 500, command: HANGS })).rejects.toThrow(/deadline bounds the whole call/);
    // It really was the deadline and not the child exiting: a case that passed because the command finished would prove nothing about a hang.
    expect(Date.now() - started).toBeLessThan(30_000);
    const message = await messageOf(run({ deadlineMs: 500, command: HANGS }));
    expect(message).toContain('still running after 500 ms and was killed');
    // And it says what it bounds rather than naming a PostgreSQL timeout nothing set.
    expect(message).toContain('sets no PostgreSQL-level timeout');
  }, 60_000);

  it('reports a migration that failed for its own reason as a failure, not as a lock', async () => {
    await expect(run({ deadlineMs: 30_000, command: `${process.execPath} -e "process.exit(3)"` })).rejects.toThrow(/a failure of its own/);
  });

  it('hands the child the test database under every name the CLI reads, and nothing it does not read', () => {
    const env = migrateEnv('postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test', { PGOPTIONS: '-c some_setting=1' });
    expect([env.TEST_DATABASE_URL, env.DATABASE_URL, env.DATABASE_MIGRATION_URL]).toEqual([
      'postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test',
      'postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test',
      'postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test',
    ]);
    // The caller's own PGOPTIONS is passed through untouched - and this file adds none, because the engine does not read it and claiming otherwise was the
    // first version of this change.
    expect(env.PGOPTIONS).toBe('-c some_setting=1');
  });

  it('separates the ends PostgreSQL and the engine report from anything else', () => {
    expect(classify('Error: Timed out trying to acquire a postgres advisory lock. See https://pris.ly/d/migrate-advisory-locking', false)).toBe('advisory-lock');
    expect(classify('ERROR: canceling statement due to lock timeout', false)).toBe('lock-timeout');
    expect(classify('error: 55P03: could not obtain lock', false)).toBe('lock-timeout');
    expect(classify('ERROR: canceling statement due to statement timeout', false)).toBe('statement-timeout');
    expect(classify('error: 57014: canceling statement', false)).toBe('statement-timeout');
    expect(classify("Error: P1001: can't reach database server", false)).toBe('failed');
    // A killed process is the deadline whatever the child happened to print first.
    expect(classify('canceling statement due to lock timeout', true)).toBe('deadline');
  });

  it('never quotes a credential out of a diagnostic', () => {
    // The half of a failure worth reading is also the half that carries the connection string, and in CI that string holds the owner password.
    const quoted = redact('Datasource "db": PostgreSQL database "clinic_test" at "postgresql://postgres:clinic_ci_owner_password@127.0.0.1:5434/clinic_test" and password=clinic_ci_owner_password');
    expect(quoted).not.toContain('clinic_ci_owner_password');
    expect(quoted).toContain('postgresql://<redacted>@127.0.0.1:5434/clinic_test');
    expect(quoted).toContain('password=<redacted>');
    expect(redact('x'.repeat(5000))).toContain('characters cut');
  });

  it('removes a whole credential whose own characters are delimiters, and knows the pwd label', () => {
    // The earlier pattern stopped at the first `/` or `@`, so a password containing either left its tail in the log: this exact string came out as
    // `://<redacted>@ss@127.0.0.1:5434/clinic_test` before the fix. Synthetic values, so a failure here prints nothing real.
    const quoted = redact('at "postgresql://app:s3cr3t/p@ss@127.0.0.1:5434/clinic_test" and pwd=hunter2 and PWD=hunter3');
    expect(quoted).not.toContain('s3cr3t');
    expect(quoted).not.toContain('ss@127.0.0.1');
    expect(quoted).not.toContain('hunter2');
    expect(quoted).not.toContain('hunter3');
    expect(quoted).toContain('postgresql://<redacted>@127.0.0.1:5434/clinic_test');
    expect(quoted).toContain('pwd=<redacted>');
  });

  it('does not turn a migration that exited 0 into a failure because of what it printed', async () => {
    // The status decides, and only then the words: a child that exits 0 has succeeded whatever it wrote, and reporting otherwise would be a message deciding
    // what happened instead of the result deciding it. This child prints a lock timeout and exits 0 - the exact shape that fooled the first version.
    const warnsAndSucceeds = `${process.execPath} -e "process.stderr.write('ERROR: canceling statement due to lock timeout'); process.exit(0)"`;
    await expect(run({ deadlineMs: 30_000, command: warnsAndSucceeds })).resolves.toBeUndefined();
  });

  it('still migrates a database that has nothing to wait for', async () => {
    // The deadline must not turn a working migration into a red. This runs the real command against the real test database, which globalSetup has already
    // migrated once - `migrate deploy` on an up-to-date database applies nothing and exits 0.
    await expect(run({ env: migrateEnv(TEST_DATABASE_URL, process.env), deadlineMs: MIGRATE_DEADLINE_MS })).resolves.toBeUndefined();
  }, 120_000);

  it('proves no PostgreSQL-level timeout is in force on a connection from this URL', async () => {
    // The case that distinguishes a claim from a fact: the first version of this change said PostgreSQL was told `lock_timeout` through PGOPTIONS. On a
    // connection opened from the same URL the migration uses, both settings are PostgreSQL's defaults - zero, meaning no timeout - which is why the
    // message no longer claims one.
    // Two halves, because either alone would be weak: the URL carries no `options` parameter for the connector to take, and a connection opened from it
    // reports PostgreSQL's defaults. Together they say nothing in this configuration sets a PostgreSQL-level timeout - which is what the message says.
    expect(new URL(TEST_DATABASE_URL).searchParams.has('options')).toBe(false);
    const client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    try {
      const { rows } = await client.query<{ lock_timeout: string; statement_timeout: string }>(
        `SELECT current_setting('lock_timeout') AS lock_timeout, current_setting('statement_timeout') AS statement_timeout`
      );
      expect(rows[0]).toEqual({ lock_timeout: '0', statement_timeout: '0' });
    } finally {
      await client.end();
    }
  });

  it('reports the engine giving up on a held advisory lock, and names the session holding it', async () => {
    // This case documents the **engine's** ten-second bound, not ours: the holder takes the same advisory lock `migrate deploy` takes, and the engine gives
    // up by itself. It is here so nobody reads the deadline as the thing that saves a held migration lock.
    const holder = new Client({ connectionString: TEST_DATABASE_URL, application_name: 'qualification-advisory-holder' });
    await holder.connect();
    try {
      await holder.query('SELECT pg_advisory_lock(72707369)');
      const started = Date.now();
      const message = await messageOf(run({ deadlineMs: 120_000 }));
      expect(Date.now() - started).toBeLessThan(120_000);
      expect(message).toContain(`its own ${ENGINE_ADVISORY_LOCK_TIMEOUT_SECONDS}-second bound`);
      expect(message).toContain('qualification-advisory-holder');
      expect(message).toMatch(/session \d+ \(role /);
    } finally {
      await holder.query('SELECT pg_advisory_unlock(72707369)').catch(() => undefined);
      await holder.end();
    }
  }, 180_000);

  it('kills a migration blocked on a held table lock, and names the session holding it', async () => {
    // The other half, and the one the deadline actually exists for: `_prisma_migrations` held exclusively is a lock the engine does **not** bound, so
    // without the deadline this call would sit there. The message has to name who held it, or the reader is sent to look for a session by hand.
    const holder = new Client({ connectionString: TEST_DATABASE_URL, application_name: 'qualification-table-holder' });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('LOCK TABLE "_prisma_migrations" IN ACCESS EXCLUSIVE MODE');
      const message = await messageOf(run({ deadlineMs: 8_000 }));
      expect(message).toContain('still running after 8000 ms and was killed');
      expect(message).toContain('qualification-table-holder');
      expect(message).toMatch(/session \d+ \(role /);
      // A diagnostic names sessions, never values.
      expect(message).not.toContain('clinic_ci_owner_password');
    } finally {
      await holder.query('ROLLBACK');
      await holder.end();
    }
  }, 120_000);
});
