import fs from 'fs';
import path from 'path';
import { env } from '../../src/config/env';
import { allDatabasesLocal, assertLocalDatabase, connectedDatabaseUrls, isLocalDatabaseUrl } from '../../src/shared/deployment';

/** Finish plan B3 (audit C1-15): destructive clinic cleanup is local by default, with explicit all-Render opt-in. */
describe('isLocalDatabaseUrl', () => {
  it.each([
    'postgresql://postgres:pw@localhost:5433/clinic_system?schema=public',
    'postgresql://postgres:pw@127.0.0.1:5434/clinic_system_dev',
    'postgresql://postgres:pw@[::1]:5432/x',
    'postgresql://u:p@db.localhost/x',
  ])('accepts %s', (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(true);
  });

  it.each([
    'postgresql://clinic:pw@db.prod.example.com:5432/clinic',
    'postgresql://clinic:pw@10.0.0.7:5432/clinic',
    'postgresql://clinic:pw@postgres:5432/clinic', // a compose service name is not this machine
    'postgresql://clinic:pw@localhost.evil.example.com/x',
    'not a url',
    '',
  ])('refuses %s', (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(false);
  });

  it('refuses a missing URL', () => {
    expect(isLocalDatabaseUrl(undefined)).toBe(false);
  });
});

describe('the clear-patient-records script', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../scripts/clear-patient-records.ts'), 'utf8');

  it('checks the database before it touches anything, and never truncates the audit trail', () => {
    expect(source).toContain("assertCleanupDatabase('clear-patient-records')");
    expect(source.indexOf("assertCleanupDatabase('clear-patient-records')")).toBeLessThan(source.indexOf('async function main'));
    expect(source).not.toMatch(/'audit_logs'/);
  });
});

/** Audit tooling item: the report-demo seed ran on staging (APP_ENV is a label), and the dev data tools write through the BYPASS client. */
describe('every database a development tool connects to', () => {
  const local = 'postgresql://postgres:pw@localhost:5433/clinic_system';
  const staging = 'postgresql://clinic:pw@db.staging.example.com:5432/clinic';

  it('is the application URL and the bypass URL (the application URL when there is no bypass one)', () => {
    expect(connectedDatabaseUrls({ DATABASE_URL: local, DATABASE_BYPASS_URL: staging })).toEqual([local, staging]);
    expect(connectedDatabaseUrls({ DATABASE_URL: local })).toEqual([local, local]);
  });

  it('must all be local: a remote bypass URL beside a local application URL is refused, and so is a remote application URL', () => {
    expect(allDatabasesLocal({ DATABASE_URL: local })).toBe(true);
    expect(allDatabasesLocal({ DATABASE_URL: local, DATABASE_BYPASS_URL: local })).toBe(true);
    expect(allDatabasesLocal({ DATABASE_URL: local, DATABASE_BYPASS_URL: staging })).toBe(false);
    expect(allDatabasesLocal({ DATABASE_URL: staging })).toBe(false);
    expect(allDatabasesLocal({})).toBe(false);
  });
});

/**
 * The guard itself, not only its pieces: assertLocalDatabase exits the process unless EVERY database the tool's clients reach is local. A local application
 * URL beside a remote bypass URL (the one the dev data tools write through) must exit - checking only DATABASE_URL, the old behaviour, lets it through.
 */
describe('assertLocalDatabase', () => {
  const local = 'postgresql://postgres:pw@localhost:5433/clinic_system';
  const staging = 'postgresql://clinic:pw@db.staging.example.com:5432/clinic';
  const config = env as { DATABASE_URL: string; DATABASE_BYPASS_URL?: string };
  const saved = { app: config.DATABASE_URL, bypass: config.DATABASE_BYPASS_URL };
  let exit: jest.SpyInstance;

  beforeEach(() => {
    exit = jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
  });
  afterEach(() => {
    exit.mockRestore();
    config.DATABASE_URL = saved.app;
    config.DATABASE_BYPASS_URL = saved.bypass;
  });

  const run = (app: string, bypass: string | undefined): void => {
    config.DATABASE_URL = app;
    config.DATABASE_BYPASS_URL = bypass;
    assertLocalDatabase('test-command');
  };

  it('exits with code 1 when the bypass URL is remote beside a local application URL', () => {
    expect(() => run(local, staging)).toThrow('exit 1');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('exits with code 1 when the application URL is remote', () => {
    expect(() => run(staging, undefined)).toThrow('exit 1');
    expect(() => run(staging, local)).toThrow('exit 1');
  });

  it('does not exit when every database is local, with or without a bypass URL', () => {
    expect(() => run(local, undefined)).not.toThrow();
    expect(() => run(local, 'postgresql://postgres:pw@127.0.0.1:5434/clinic_system_dev')).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('the seed-report-demo script', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../scripts/seed-report-demo.ts'), 'utf8');

  it('refuses a database that is not on this machine before it writes anything', () => {
    expect(source).toContain("assertLocalDatabase('seed-report-demo')");
    expect(source.indexOf("assertLocalDatabase('seed-report-demo')")).toBeLessThan(source.indexOf('await volume(dryRun)'));
    expect(source.indexOf("assertLocalDatabase('seed-report-demo')")).toBeLessThan(source.indexOf('await seedWalk(dryRun)'));
  });
});
