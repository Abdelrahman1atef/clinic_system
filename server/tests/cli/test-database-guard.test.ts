import { execFileSync } from 'child_process';
import path from 'path';
import { allDatabasesAreTestDatabases, isTestDatabaseUrl } from '../../src/shared/deployment';

/**
 * Owner decision, 2026-12-17 (issue #108): the automated sweep that deletes rows runs against the test database only. The guard is a refusal
 * with a reason, not a warning - and the predicate follows the same fact the harness already enforces (`tests/setup/env.ts` requires a name
 * ending in `_test`), so a database that the test suite would accept is a database this guard accepts.
 */
describe('isTestDatabaseUrl', () => {
  it.each([
    'postgresql://postgres:pw@127.0.0.1:5434/clinic_078_accounting_shard1_test?schema=public',
    'postgresql://postgres:pw@localhost:5433/clinic_system_test',
    'postgresql://u:p@[::1]:5432/x_test?schema=public',
  ])('accepts %s', (url) => {
    expect(isTestDatabaseUrl(url)).toBe(true);
  });

  it.each([
    'postgresql://postgres:pw@localhost:5433/clinic_system',
    'postgresql://clinic:pw@db.prod.example.com:5432/clinic',
    'postgresql://postgres:pw@localhost:5433/clinic_test_backup',
    'not a url',
    '',
  ])('refuses %s', (url) => {
    expect(isTestDatabaseUrl(url)).toBe(false);
  });

  it('refuses a missing URL', () => {
    expect(isTestDatabaseUrl(undefined)).toBe(false);
  });
});

describe('every database a delete path connects to', () => {
  const test = 'postgresql://postgres:pw@localhost:5434/clinic_system_test';
  const dev = 'postgresql://postgres:pw@localhost:5433/clinic_system';

  it('is a test database only when both the application and bypass clients are', () => {
    expect(allDatabasesAreTestDatabases({ DATABASE_URL: test })).toBe(true);
    expect(allDatabasesAreTestDatabases({ DATABASE_URL: test, DATABASE_BYPASS_URL: test })).toBe(true);
    // A test application URL beside a development bypass URL is not: the delete path writes through the bypass client.
    expect(allDatabasesAreTestDatabases({ DATABASE_URL: test, DATABASE_BYPASS_URL: dev })).toBe(false);
    expect(allDatabasesAreTestDatabases({ DATABASE_URL: dev })).toBe(false);
  });
});

describe('the demo clinic reset refuses outside a test database', () => {
  const run = (url: string): { code: number; out: string } => {
    try {
      const stdout = execFileSync(process.execPath, [require.resolve('tsx/cli'), path.resolve(__dirname, '../../src/cli/demo-clinic.ts'), '--reset'], {
        cwd: path.resolve(__dirname, '../..'),
        env: { ...process.env, DATABASE_URL: url, DEMO_PASSWORD: 'Demo-Password-1' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 60_000,
      });
      return { code: 0, out: stdout };
    } catch (error) {
      const failure = error as { status?: number; stdout?: string; stderr?: string };
      return { code: failure.status ?? 1, out: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
    }
  };

  it.each([
    ['a development database', 'postgresql://postgres:pw@localhost:5433/clinic_system'],
    ['a remote database that is named like a test one', 'postgresql://u:p@staging.example.com/clinic_staging_test'],
  ])('refuses --reset on %s, before it reads or writes anything', (_label, url) => {
    const r = run(url);
    expect(r.code).toBe(1);
    expect(r.out).toContain('demo:clinic --reset');
    expect(r.out).toContain('test database only');
  }, 90_000);
});
