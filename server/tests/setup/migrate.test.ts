import path from 'path';

import { MIGRATE_DEADLINE_MS, MIGRATE_STATEMENT_TIMEOUT_MS, MIGRATE_LOCK_TIMEOUT_MS, migrateEnv, runMigrate } from './migrate';
import { TEST_DATABASE_URL } from './env';

/**
 * 079 (#1088): the migration has an end, and the end says what it was waiting on.
 *
 * The defect these cases exist for is not a wrong value - it is a run that never finished and never printed. Two shards on master's `CI main` sat in the
 * jest step for over two hours because `prisma migrate deploy` waits on PostgreSQL's migration advisory lock in silence and jest does not time out
 * `globalSetup`. A case for "it eventually fails" is the only kind that catches that.
 */

const SERVER_ROOT = path.resolve(__dirname, '../..');

/** A child that hangs on purpose: the deadline has to kill it, not wait for it. */
const HANGS = `${process.execPath} -e "setTimeout(() => {}, 60000)"`;

describe('the migration globalSetup runs has an end', () => {
  it('kills a migration that outlives its deadline, and the error names the lock it waits on', () => {
    const started = Date.now();
    expect(() => runMigrate({ cwd: SERVER_ROOT, env: process.env, deadlineMs: 500, command: HANGS }))
      .toThrow(/migration advisory lock/);
    // It really was the deadline and not the child exiting: a case that passed because the command finished would prove nothing about a hang.
    expect(Date.now() - started).toBeLessThan(30_000);
    try {
      runMigrate({ cwd: SERVER_ROOT, env: process.env, deadlineMs: 500, command: HANGS });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain('still running after 500 ms and was killed');
      expect(message).toContain(`lock_timeout=${MIGRATE_LOCK_TIMEOUT_MS}`);
      expect(message).toContain(`statement_timeout=${MIGRATE_STATEMENT_TIMEOUT_MS}`);
    }
  }, 60_000);

  it('names a failed migration as a failure, not as a wait', () => {
    // The other half: a command that exits non-zero must not be reported as a deadline, or a broken schema reads as a hung lock.
    expect(() => runMigrate({ cwd: SERVER_ROOT, env: process.env, deadlineMs: 30_000, command: `${process.execPath} -e "process.exit(3)"` }))
      .toThrow(/it exited 3/);
  });

  it('tells PostgreSQL to give up on its own, and keeps any PGOPTIONS the caller had', () => {
    const env = migrateEnv('postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test', { PGOPTIONS: '-c some_setting=1' });
    expect(env.PGOPTIONS).toBe(`-c some_setting=1 -c lock_timeout=${MIGRATE_LOCK_TIMEOUT_MS} -c statement_timeout=${MIGRATE_STATEMENT_TIMEOUT_MS}`);
    // The CLI reads all three names, and the migration must run against the test database under each of them.
    expect([env.TEST_DATABASE_URL, env.DATABASE_URL, env.DATABASE_MIGRATION_URL])
      .toEqual(['postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test', 'postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test', 'postgresql://postgres:x@127.0.0.1:5434/clinic_078_accounting_probe_test']);
  });

  it('still migrates a database that has nothing to wait for', () => {
    // The deadline must not turn a working migration into a red. This runs the real command against the real test database, which globalSetup has
    // already migrated once - `migrate deploy` on an up-to-date database applies nothing and exits 0.
    expect(() => runMigrate({ cwd: SERVER_ROOT, env: migrateEnv(TEST_DATABASE_URL, process.env), deadlineMs: MIGRATE_DEADLINE_MS })).not.toThrow();
  }, 120_000);
});
