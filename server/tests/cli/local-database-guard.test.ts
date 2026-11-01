import fs from 'fs';
import path from 'path';
import { isLocalDatabaseUrl } from '../../src/shared/deployment';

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
