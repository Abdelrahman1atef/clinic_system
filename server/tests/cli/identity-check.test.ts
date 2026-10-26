import { PrismaClient } from '@prisma/client';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { TEST_APP_DATABASE_URL, TEST_BYPASS_DATABASE_URL, TEST_DATABASE_URL } from '../setup/env';
import { checkIdentities, checkConnectionUrl } from '../../src/cli/identity-check';

/**
 * 043 (audit 2026-10-25 DOC-OPS-08): `identity-check` connected through DATABASE_URL — in production the application role
 * `clinic_app`. `users` is under forced row-level security and `identities` is revoked from that role, so the check saw no
 * staff before 035 ("No problem found" — a false all-clear) and was refused after. It reads through the bypass connection
 * (the owner's as a fallback), never the application role.
 */
describe('identity-check connection (043, DOC-OPS-08)', () => {
  beforeAll(async () => {
    await resetDb();
    await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('connects through DATABASE_BYPASS_URL, else DATABASE_MIGRATION_URL — never the application role', () => {
    expect(checkConnectionUrl({ DATABASE_URL: 'postgresql://clinic_app@h/db', DATABASE_BYPASS_URL: 'postgresql://clinic_bypass@h/db', DATABASE_MIGRATION_URL: 'postgresql://owner@h/db' })).toBe('postgresql://clinic_bypass@h/db');
    expect(checkConnectionUrl({ DATABASE_URL: 'postgresql://clinic_app@h/db', DATABASE_MIGRATION_URL: 'postgresql://owner@h/db' })).toBe('postgresql://owner@h/db');
    expect(() => checkConnectionUrl({ DATABASE_URL: 'postgresql://clinic_app@h/db' })).toThrow(/DATABASE_BYPASS_URL/);
  });

  it('expands ${DB_*} references in the URL as the API does', () => {
    expect(checkConnectionUrl({ DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:${DB_BYPASS_PASSWORD}@h/db', DB_BYPASS_PASSWORD: 's3cret' })).toBe('postgresql://clinic_bypass:s3cret@h/db');
  });

  it('sees every staff row and the identities through the bypass connection — the application role sees neither', async () => {
    const bypass = new PrismaClient({ datasourceUrl: TEST_BYPASS_DATABASE_URL });
    const app = new PrismaClient({ datasourceUrl: TEST_APP_DATABASE_URL });
    const owner = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    try {
      const report = await checkIdentities(bypass);
      expect(report.phase).toBe('after');
      expect(report.staff).toBeGreaterThan(0);
      expect(report.identities).toBeGreaterThan(0);
      expect(report.problems).toEqual([]);
      // Why: through clinic_app the staff count reads 0 (forced RLS, no organisation) and identities is refused.
      await expect(checkIdentities(app)).rejects.toThrow();
      const [{ staff }] = await owner.$queryRaw<{ staff: number }[]>`SELECT count(*)::int AS staff FROM users`;
      expect(report.staff).toBe(staff);
    } finally {
      await Promise.all([bypass.$disconnect(), app.$disconnect(), owner.$disconnect()]);
    }
  });
});
