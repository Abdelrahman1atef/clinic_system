import { spawnSync } from 'child_process';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { TEST_BYPASS_DATABASE_URL, TEST_DATABASE_URL } from '../setup/env';
import { LOCAL_ENV } from '../architecture/env-guard-cases';
import { BYPASS_GROUP } from '../../src/cli/db-roles';
import { checkRls } from '../../src/cli/rls-check';
import { assertBypassRoleReads } from '../../src/config/db-bypass';

/**
 * D3 P1 (managed PostgreSQL without a superuser or BYPASSRLS): the cross-organisation roles reach every row through one permissive
 * `rls_bypass` policy per table (membership of `clinic_rls_bypass`), and the application role never does. Tenant isolation itself is
 * proven by contract.test.ts; this file proves the second door exists, is the only one, and stays shut for `clinic_app`.
 */
const app = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const bypass = new PrismaClient({ datasources: { db: { url: TEST_BYPASS_DATABASE_URL } } });
const MEMBER = 'p1_probe_member';
const OUTSIDER = 'p1_probe_outsider';
const NOT_INHERITING = 'p1_probe_noinherit';

let a: SeededContext;
let b: SeededContext;

beforeAll(async () => {
  await resetDb();
  a = await seedOrgBranchAdmin();
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Clinic B', slug: 'clinic-b' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'B main', code: 'B-1', is_main: true } });
  b = { organizationId: organization.id, branchId: branch.id } as SeededContext;
  await prisma.patient.create({ data: { branch_id: a.branchId, patient_number: 'PA-1', first_name: 'A', last_name: 'Test', phone: '+966500000001' } });
  await prisma.patient.create({ data: { branch_id: b.branchId, patient_number: 'PB-1', first_name: 'B', last_name: 'Test', phone: '+966500000002' } });
  await dropProbes();
  // Roles that have never had the BYPASSRLS attribute: whatever they read, they read through the policy.
  await createProbe(MEMBER, 'INHERIT');
  await prisma.$executeRawUnsafe(`GRANT ${BYPASS_GROUP} TO ${MEMBER}`);
  // #915: the two ways to be outside it - never put in the group, and put in it without inheriting what it may do.
  await createProbe(OUTSIDER, 'INHERIT');
  await createProbe(NOT_INHERITING, 'NOINHERIT');
  await prisma.$executeRawUnsafe(`GRANT ${BYPASS_GROUP} TO ${NOT_INHERITING}`);
});

const createProbe = async (role: string, inherit: 'INHERIT' | 'NOINHERIT') => {
  await prisma.$executeRawUnsafe(`CREATE ROLE ${role} LOGIN PASSWORD 'p1probe' NOSUPERUSER NOBYPASSRLS ${inherit}`);
  await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await prisma.$executeRawUnsafe(`GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA public TO ${role}`);
};

const dropProbes = async () => {
  for (const role of [MEMBER, OUTSIDER, NOT_INHERITING]) {
    if ((await prisma.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM pg_roles WHERE rolname = '${role}'`)).length === 0) continue;
    await prisma.$executeRawUnsafe(`DROP OWNED BY ${role}`);
    await prisma.$executeRawUnsafe(`DROP ROLE ${role}`);
  }
};

const urlAs = (role: string): string => {
  const url = new URL(TEST_DATABASE_URL);
  url.username = role;
  url.password = 'p1probe';
  return url.toString();
};

afterAll(async () => {
  await dropProbes().catch(() => undefined);
  await app.$disconnect();
  await bypass.$disconnect();
  await disconnectDb();
});

describe('rls_bypass policies (D3 P1)', () => {
  it('every table under row-level security has its tenant policy AND the permissive bypass policy for the group role', async () => {
    const rows = await prisma.$queryRawUnsafe<{ relname: string; policies: string[] }[]>(
      `SELECT c.relname, coalesce(array_agg(p.policyname::text) FILTER (WHERE p.policyname IS NOT NULL), '{}') AS policies
       FROM pg_class c LEFT JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = c.relname
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity GROUP BY c.relname ORDER BY c.relname`
    );
    expect(rows.length).toBeGreaterThan(90);
    const missing = rows.filter((r) => !r.policies.includes('rls_bypass')).map((r) => r.relname);
    expect(missing).toEqual([]);
    const withTenant = rows.filter((r) => r.policies.includes('tenant_isolation'));
    expect(withTenant.length).toBeGreaterThan(90);
    expect(rows.filter((r) => r.policies.includes('tenant_isolation') && !r.policies.includes('rls_bypass'))).toEqual([]);
  });

  it('the bypass policy is permissive, for the group role only, and open for every command', async () => {
    const rows = await prisma.$queryRawUnsafe<{ permissive: string; roles: string[]; cmd: string; qual: string; with_check: string }[]>(
      `SELECT permissive, roles::text[] AS roles, cmd, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND policyname = 'rls_bypass'`
    );
    expect(rows.length).toBeGreaterThan(90);
    for (const row of rows) expect(row).toMatchObject({ permissive: 'PERMISSIVE', roles: [BYPASS_GROUP], cmd: 'ALL', qual: 'true', with_check: 'true' });
  });

  it('clinic_bypass reads and writes every organisation, with no organisation set', async () => {
    expect((await bypass.patient.findMany({ orderBy: { patient_number: 'asc' } })).map((p) => p.patient_number)).toEqual(['PA-1', 'PB-1']);
    const room = await bypass.room.create({ data: { branch_id: b.branchId, organization_id: b.organizationId, name: 'Bypass room' } });
    expect(room.organization_id).toBe(b.organizationId);
  });

  it('a member of the group that has never had BYPASSRLS reads and writes every organisation through the policy alone', async () => {
    const member = new PrismaClient({ datasources: { db: { url: urlAs(MEMBER) } } });
    try {
      const [attrs] = await member.$queryRaw<{ rolbypassrls: boolean; rolsuper: boolean }[]>`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`;
      expect(attrs).toEqual({ rolbypassrls: false, rolsuper: false });
      expect((await member.patient.findMany({ orderBy: { patient_number: 'asc' } })).map((p) => p.patient_number)).toEqual(['PA-1', 'PB-1']);
      const room = await member.room.create({ data: { branch_id: a.branchId, organization_id: a.organizationId, name: 'Member room' } });
      expect(room.organization_id).toBe(a.organizationId);
    } finally {
      await member.$disconnect();
    }
  });

  it('clinic_bypass is a member of the group, and clinic_app is not - not even through another role', async () => {
    const [row] = await prisma.$queryRawUnsafe<{ bypass_member: boolean; app_member: boolean; app_usage: boolean }[]>(
      `SELECT pg_has_role('clinic_bypass', '${BYPASS_GROUP}', 'MEMBER') AS bypass_member,
              pg_has_role('clinic_app', '${BYPASS_GROUP}', 'MEMBER') AS app_member,
              pg_has_role('clinic_app', '${BYPASS_GROUP}', 'USAGE') AS app_usage`
    );
    expect(row).toEqual({ bypass_member: true, app_member: false, app_usage: false });
  });

  it('the application role still sees only its own organisation', async () => {
    const seen = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.organization_id', ${b.organizationId}, true)`;
      return tx.patient.findMany();
    });
    expect(seen.map((p) => p.patient_number)).toEqual(['PB-1']);
  });

  describe('start-up check', () => {
    const probe = async (url: string) => {
      jest.resetModules();
      const previous = process.env.DATABASE_URL;
      process.env.DATABASE_URL = url;
      try {
        const db = await import('../../src/config/db');
        const result = await db.assertApplicationRoleIsSafe({ production: true, warn: jest.fn() }).then(() => 'ok', (err: Error) => err.message);
        await db.basePrisma.$disconnect();
        return result;
      } finally {
        process.env.DATABASE_URL = previous;
      }
    };

    it('refuses an application role that is a member of the bypass group, in production', async () => {
      expect(await probe(urlAs(MEMBER))).toMatch(/member of clinic_rls_bypass/);
    });

    it('accepts the real application role', async () => {
      expect(await probe(process.env.DATABASE_URL as string)).toBe('ok');
    });
  });

  // One REVOKE away at any time, and nothing says so: the reads come back empty and the writes go on succeeding.
  describe('a bypass connection that reads nothing (#915)', () => {
    const connectedAs = async <T>(role: string, fn: (db: PrismaClient) => Promise<T>): Promise<T> => {
      const db = new PrismaClient({ datasources: { db: { url: urlAs(role) } } });
      return fn(db).finally(() => db.$disconnect());
    };

    it.each([OUTSIDER, NOT_INHERITING])('refuses to start in production as %s, names the repair, and only warns in development', async (role) => {
      await connectedAs(role, async (db) => {
        expect(await db.patient.count()).toBe(0);
        const warn = jest.fn();
        await expect(assertBypassRoleReads({ production: true, warn }, db)).rejects.toThrow(new RegExp(`"${role}" reads no rows.*npm run db:roles`));
        expect(warn).not.toHaveBeenCalled();
        await assertBypassRoleReads({ production: false, warn }, db);
        expect(warn).toHaveBeenCalledTimes(1);
      });
    });

    it('accepts a member that reads through the policy alone, and the real bypass role', async () => {
      const warn = jest.fn();
      await connectedAs(MEMBER, (db) => assertBypassRoleReads({ production: true, warn }, db));
      await assertBypassRoleReads({ production: true, warn }, bypass);
      expect(warn).not.toHaveBeenCalled();
    });

    it('rls-check reports it, so a restore whose roles did not come back fails', async () => {
      const lines: string[] = [];
      expect(await checkRls(app, undefined, (line) => lines.push(line), OUTSIDER)).toEqual([`${OUTSIDER}: reads no rows`]);
      expect(lines.join('\n')).toMatch(new RegExp(`PROBLEM — ${OUTSIDER} reads no rows.*db-roles`));
      expect(await checkRls(app, undefined, () => undefined, MEMBER)).toEqual([]);
    });

    it('the server itself does not start on one', () => {
      const run = spawnSync(process.execPath, [require.resolve('tsx/cli'), 'src/server.ts'], {
        cwd: path.resolve(__dirname, '../..'),
        encoding: 'utf8',
        timeout: 90_000,
        env: { ...process.env, ...LOCAL_ENV, DEV_QUICK_LOGIN: '', DEV_TIME_TRAVEL: '', DATABASE_URL: process.env.DATABASE_URL, DATABASE_BYPASS_URL: urlAs(OUTSIDER) },
      });
      expect(`${run.stdout}${run.stderr}`).toContain(`The bypass database role \\"${OUTSIDER}\\" reads no rows`);
      expect(run.status).toBe(1);
    }, 100_000);
  });
});
