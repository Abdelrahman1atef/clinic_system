import { parseSeedArgs, SeedServicesRefusal } from '../../src/cli/seed-services';

/**
 * Owner report 2026-12-23 (#527): the one-shot command that fills a price list on an installation that already exists.
 * These are its arguments only - the seeding itself is proved against the seeder it calls, in
 * `tests/dental-depth/work.test.ts` and `tests/cli/bootstrap.test.ts`, so this file has no database.
 */
describe('seed-services CLI arguments', () => {
  it('reads both spellings, and nothing at all means every clinic', () => {
    expect(parseSeedArgs([])).toEqual({});
    expect(parseSeedArgs(['--org-id', 'abc'])).toEqual({ orgId: 'abc' });
    expect(parseSeedArgs(['--org-name=Jawda Dental'])).toEqual({ orgName: 'Jawda Dental' });
    expect(parseSeedArgs(['--branch-id', 'b1', '--org-id', 'o1'])).toEqual({ branchId: 'b1', orgId: 'o1' });
  });

  // A flag the command does not know is refused rather than ignored: `--dry-run` today would otherwise seed every clinic on
  // the machine while the person who typed it believed nothing had been written.
  it('refuses an unknown flag and a flag with no value', () => {
    expect(() => parseSeedArgs(['--dry-run'])).toThrow(SeedServicesRefusal);
    expect(() => parseSeedArgs(['--dry-run'])).toThrow(/unknown argument/);
    expect(() => parseSeedArgs(['--org-id'])).toThrow(/needs a value/);
    expect(() => parseSeedArgs(['--org-id', '--org-name', 'Jawda'])).toThrow(/needs a value/);
    expect(() => parseSeedArgs(['--org-id='])).toThrow(/needs a value/);
  });
});
