import fs from 'fs';
import path from 'path';
import { allDatabasesLocal, connectedDatabaseUrls, isLocalDatabaseUrl } from '../../src/shared/deployment';

/** Finish plan B3 (audit C1-15): the tool that truncates every clinic's records runs only against a database on this machine. */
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
    expect(source).toContain("assertLocalDatabase('clear-patient-records')");
    expect(source.indexOf('assertLocalDatabase(')).toBeLessThan(source.indexOf('TRUNCATE'));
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

describe('the seed-report-demo script', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../scripts/seed-report-demo.ts'), 'utf8');

  it('refuses a database that is not on this machine before it writes anything', () => {
    expect(source).toContain("assertLocalDatabase('seed-report-demo')");
    expect(source.indexOf("assertLocalDatabase('seed-report-demo')")).toBeLessThan(source.indexOf('await volume(dryRun)'));
    expect(source.indexOf("assertLocalDatabase('seed-report-demo')")).toBeLessThan(source.indexOf('await seedWalk(dryRun)'));
  });
});
