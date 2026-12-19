import { execSync } from 'child_process';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { ensureRoles } from '../../src/cli/db-roles';
import { BYPASS_GROUP, QUEUE_ROLE, STORE_ROLE } from '../../src/cli/db-roles';
import { TEST_DATABASE_URL, TEST_DB_ROLE_PASSWORD } from '../setup/env';

/**
 * D3 P1: a managed PostgreSQL service gives the migration owner CREATEROLE and CREATEDB - no SUPERUSER, no BYPASSRLS. This builds such a
 * database next to the test one (a non-superuser owner, a fresh database), runs the roles and every recorded migration as that owner and
 * checks that the application works the way it does on a superuser-owned one: the migrations' data steps ran, the owner and clinic_bypass
 * reach every organisation through the `rls_bypass` policies, and clinic_app is still held to one organisation.
 */
const OWNER = 'p1_managed_owner';
const OWNER_PASSWORD = 'p1managed';
const DATABASE = 'p1_managed_test';

const urlFor = (user: string, password: string, database: string): string => {
  const url = new URL(TEST_DATABASE_URL);
  url.username = user;
  url.password = password;
  url.pathname = `/${database}`;
  return url.toString();
};

const admin = new PrismaClient({ datasources: { db: { url: urlFor(new URL(TEST_DATABASE_URL).username, decodeURIComponent(new URL(TEST_DATABASE_URL).password), 'postgres') } } });
const ownerUrl = urlFor(OWNER, OWNER_PASSWORD, DATABASE);
const owner = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
const bypass = new PrismaClient({ datasources: { db: { url: urlFor('clinic_bypass', TEST_DB_ROLE_PASSWORD, DATABASE) } } });
const app = new PrismaClient({ datasources: { db: { url: urlFor('clinic_app', TEST_DB_ROLE_PASSWORD, DATABASE) } } });
let inheritedBeforeRepair: boolean | undefined;

const teardown = async () => {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  if ((await admin.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM pg_roles WHERE rolname = '${OWNER}'`)).length > 0) {
    await admin.$executeRawUnsafe(`DROP OWNED BY ${OWNER}`);
    await admin.$executeRawUnsafe(`DROP ROLE ${OWNER}`);
  }
};

jest.setTimeout(600_000);

beforeAll(async () => {
  await teardown();
  await admin.$executeRawUnsafe(`CREATE ROLE ${OWNER} LOGIN CREATEROLE CREATEDB NOSUPERUSER NOBYPASSRLS PASSWORD '${OWNER_PASSWORD}'`);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${DATABASE} OWNER ${OWNER}`);
  const [version] = await admin.$queryRaw<{ version: number }[]>`SELECT current_setting('server_version_num')::int AS version`;
  if (version.version >= 160000) {
    // PG16 CREATEROLE may administer only roles it has ADMIN on. Reproduce managed services' automatic non-inherited grant - over **every role
    // db-roles manages**, derived from the module rather than typed here. The list was three names, and `app_session_store` and `app_queue` were
    // left out: on this cluster those roles exist already, created by another principal, so `ensureRoles` reached `ALTER ROLE app_session_store`
    // and PG16 refused it with "permission denied to alter role ... Only roles with the CREATEROLE attribute and the ADMIN option". A managed
    // service that pre-created those two would have done exactly the same, so the simulation was incomplete rather than the product wrong: the
    // owner that creates a role holds ADMIN on it by PG16's own rule.
    const managed = ['clinic_app', 'clinic_bypass', BYPASS_GROUP, STORE_ROLE, QUEUE_ROLE];
    const present = await admin.$queryRawUnsafe<{ rolname: string }[]>(
      `SELECT rolname FROM pg_roles WHERE rolname IN (${managed.map((role) => `'${role}'`).join(', ')})`,
    );
    await admin.$executeRawUnsafe(`GRANT ${present.map((role) => role.rolname).join(', ')} TO ${OWNER} WITH ADMIN TRUE, INHERIT FALSE`);
    const [before] = await owner.$queryRaw<{ usage: boolean }[]>`SELECT pg_has_role(current_user, 'clinic_rls_bypass', 'USAGE') AS usage`;
    inheritedBeforeRepair = before.usage;
  }
  const passwords = { app: TEST_DB_ROLE_PASSWORD, bypass: TEST_DB_ROLE_PASSWORD };
  await ensureRoles(ownerUrl, passwords);
  try {
    execSync('npx prisma migrate deploy', {
      cwd: path.resolve(__dirname, '../..'),
      stdio: 'pipe',
      env: { ...process.env, DATABASE_URL: ownerUrl, DATABASE_MIGRATION_URL: ownerUrl },
    });
  } catch (err) {
    // The output is the diagnosis: `execSync` throws "Command failed: npx prisma migrate deploy" and swallows what prisma said, so a migration that a
    // non-superuser owner cannot apply - `permission denied to change default privileges`, on a statement that a superuser runs happily - reached the
    // reviewer as a command that failed and nothing else (#288). Prisma names the migration and the error; the step now carries both.
    const failure = err as { stdout?: string; stderr?: string };
    throw new Error(`prisma migrate deploy failed as the non-superuser owner ${OWNER}:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`);
  }
  await ensureRoles(ownerUrl, passwords);
});

afterAll(async () => {
  await owner.$disconnect();
  await bypass.$disconnect();
  await app.$disconnect();
  await teardown().catch(() => undefined);
  await admin.$disconnect();
});

describe('a database owned by a non-superuser (managed PostgreSQL)', () => {
  it('repairs PG16 ADMIN membership with INHERIT FALSE into effective owner USAGE', async () => {
    if (inheritedBeforeRepair !== undefined) expect(inheritedBeforeRepair).toBe(false);
    const [after] = await owner.$queryRaw<{ usage: boolean }[]>`SELECT pg_has_role(current_user, 'clinic_rls_bypass', 'USAGE') AS usage`;
    expect(after.usage).toBe(true);
  });
  it('the owner is neither a superuser nor BYPASSRLS, and every migration was applied', async () => {
    const [role] = await owner.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
    const [ledger] = await owner.$queryRaw<{ unfinished: number; applied: number }[]>`
      SELECT count(*) FILTER (WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL)::int AS unfinished, count(*)::int AS applied FROM _prisma_migrations`;
    expect(ledger.unfinished).toBe(0);
    expect(ledger.applied).toBeGreaterThan(70);
  });

  it('the roles exist without the BYPASSRLS attribute; the owner and clinic_bypass belong to the group, clinic_app does not', async () => {
    const rows = await owner.$queryRawUnsafe<{ rolname: string; rolbypassrls: boolean; rolsuper: boolean }[]>(
      `SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname IN ('clinic_app', 'clinic_bypass', '${BYPASS_GROUP}') ORDER BY rolname`
    );
    expect(rows.map((r) => r.rolname)).toEqual(['clinic_app', 'clinic_bypass', BYPASS_GROUP]);
    expect(rows.filter((r) => r.rolsuper)).toEqual([]);
    expect(rows.find((r) => r.rolname === 'clinic_app')?.rolbypassrls).toBe(false);
    const [member] = await owner.$queryRawUnsafe<{ owner: boolean; bypass: boolean; app: boolean }[]>(
      `SELECT pg_has_role('${OWNER}', '${BYPASS_GROUP}', 'MEMBER') AS owner, pg_has_role('clinic_bypass', '${BYPASS_GROUP}', 'MEMBER') AS bypass, pg_has_role('clinic_app', '${BYPASS_GROUP}', 'MEMBER') AS app`
    );
    expect(member).toEqual({ owner: true, bypass: true, app: false });
  });

  it('every table under row-level security carries the bypass policy', async () => {
    const [row] = await owner.$queryRaw<{ without: number; total: number }[]>`
      SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass'))::int AS without,
             count(*)::int AS total
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity`;
    expect(row.total).toBeGreaterThan(90);
    expect(row.without).toBe(0);
  });

  it('the owner (data steps), clinic_bypass and clinic_app each see what they should', async () => {
    const orgs = [await owner.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Managed A', slug: 'managed-a' } }), await owner.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Managed B', slug: 'managed-b' } })];
    const branches = [];
    for (const [i, org] of orgs.entries()) {
      branches.push(await owner.branch.create({ data: { organization_id: org.id, name: `Main ${i}`, code: `M-${i}`, is_main: true } }));
    }
    for (const [i, branch] of branches.entries()) {
      await owner.patient.create({ data: { branch_id: branch.id, patient_number: `MP-${i}`, first_name: 'M', last_name: 'Test', phone: `+96650000010${i}` } });
    }
    // The owner's own writes and reads cover both organisations (FORCE ROW LEVEL SECURITY applies to it too - the policy lets it through).
    expect(await owner.patient.count()).toBe(2);
    expect(await bypass.patient.count()).toBe(2);
    const scoped = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.organization_id', ${orgs[0].id}, true)`;
      return tx.patient.findMany();
    });
    expect(scoped.map((p) => p.patient_number)).toEqual(['MP-0']);
    expect(await app.patient.count()).toBe(0); // no organisation set: nothing
  });
});
