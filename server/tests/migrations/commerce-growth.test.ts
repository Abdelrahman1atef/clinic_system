import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/**
 * 028 T010: the data steps of the `commerce_growth` migration, replayed on an empty database that already holds an
 * organisation (the suite truncates every table, so the seeded rows are gone). Statements that change the table shapes
 * (`ALTER TABLE`) or read the dropped `subscription_plan` label ran when the migration was applied and are skipped.
 */
const MODULE_KEYS = 20;

const dataStepStatements = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_commerce_growth'));
  if (!folder) throw new Error('commerce_growth migration not found');
  const sql = fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
  const step = sql.slice(sql.indexOf('-- ---- DATA STEP 1'));
  return step
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !/^ALTER TABLE/i.test(s) && !/subscription_plan/.test(s))
    // The suite already put the Enterprise row back (tests/setup/db.ts); the replay must not collide with it.
    .map((s) => (/^INSERT INTO "plans"/.test(s) ? `${s} ON CONFLICT DO NOTHING` : s));
};

const runDataSteps = async (only?: RegExp) => {
  for (const statement of dataStepStatements()) if (!only || only.test(statement)) await prisma.$executeRawUnsafe(statement);
};

describe('migration commerce_growth: data steps', () => {
  beforeEach(async () => {
    await resetDb();
    // The suite's own Dentistry rows (tests/setup/db.ts) would collide with the migration's inserts.
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_give_dentistry ON "organizations"`);
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_drop_specialties ON "organizations"`);
    await prisma.$executeRawUnsafe(`DELETE FROM "specialties"`);
  });
  afterAll(disconnectDb);

  it('seeds the four placeholder plans, Enterprise with every module and no limits', async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM "plans"`); // no organisation exists yet: drop the row the suite put back
    await runDataSteps();
    const plans = await prisma.plan.findMany({ orderBy: { sort_order: 'asc' } });
    expect(plans.map((p) => p.code)).toEqual(['starter', 'clinic', 'multi_branch', 'enterprise']);
    expect(plans.every((p) => !p.is_public && p.status === 'active')).toBe(true);
    const enterprise = plans[3];
    expect(enterprise.id).toBe('00000000-0000-4000-8000-0000000000e1');
    expect(enterprise.module_keys).toHaveLength(MODULE_KEYS);
    expect(enterprise.limits).toEqual({ users: null, providers: null, branches: null, messages_per_month: null, storage_bytes: null });
    // every plan includes the essential modules; Starter is a strict subset of Clinic, Clinic of Enterprise
    for (const p of plans) expect(p.module_keys).toEqual(expect.arrayContaining(['core.patients', 'core.scheduling', 'core.encounters', 'core.admin']));
    const keys = (code: string) => new Set(plans.find((p) => p.code === code)!.module_keys);
    for (const k of keys('starter')) expect(keys('clinic').has(k)).toBe(true);
    for (const k of keys('clinic')) expect(keys('enterprise').has(k)).toBe(true);
  });

  it('puts every existing organisation on Enterprise and gives it Dentistry as the primary specialty', async () => {
    const { organizationId } = await seedOrgBranchAdmin();
    await runDataSteps();
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, include: { plan: true } });
    expect(org.plan.code).toBe('enterprise');
    const specialties = await prisma.organizationSpecialty.findMany({ where: { organization_id: organizationId }, include: { specialty: true } });
    expect(specialties).toHaveLength(1);
    expect(specialties[0]).toMatchObject({ is_primary: true });
    expect(specialties[0].specialty).toMatchObject({ slug: 'dentistry', status: 'available', module_keys: ['dental.chart', 'dental.perio'] });
  });

  it('seeds the body regions, the passkey setting and one flag per non-essential module key', async () => {
    await runDataSteps();
    const regions = await prisma.bodyRegion.findMany({ include: { parent: true } });
    expect(regions.map((r) => r.slug).sort()).toEqual(['head-and-neck', 'mouth', 'teeth']);
    expect(regions.find((r) => r.slug === 'teeth')?.parent?.slug).toBe('mouth');
    expect((await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'passkey_required' } })).value).toBe(false);
    const flags = await prisma.featureFlag.findMany();
    const keys = flags.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['dental.perio', 'dental.perio.3d', 'core.communication.automations.basic', 'org.multibranch']));
    expect(keys).not.toContain('core.patients');
    expect(flags.every((f) => f.default_enabled && f.starts_at === null)).toBe(true);
  });

  it('adds support_access and plan permission pairs once, with Owner-only support access and Owner/Admin plan read', async () => {
    const { organizationId } = await seedOrgBranchAdmin();
    await runDataSteps();
    await prisma.$executeRawUnsafe(
      `INSERT INTO "role_permissions" ("role_id","permission_id","scope") SELECT r."id", p."id", 'all' FROM "roles" r JOIN "permissions" p ON p."resource"='plan' AND p."action"='read' WHERE r."slug"='doctor' AND r."organization_id"='${organizationId}'::uuid`
    ); // a custom grant made by an administrator, deleted again below to prove the data step never reads it
    await prisma.$executeRawUnsafe(`DELETE FROM "role_permissions" WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "slug"='doctor')`);
    await runDataSteps(/permissions/); // the permission step alone is idempotent (the seeds run once, with the migration)
    const grants = await prisma.rolePermission.findMany({
      where: { role: { organization_id: organizationId }, permission: { resource: { in: ['support_access', 'plan'] } } },
      include: { role: { select: { slug: true } }, permission: { select: { resource: true, action: true } } },
    });
    const bySlug: Record<string, string[]> = {};
    for (const g of grants) (bySlug[g.role.slug] ??= []).push(`${g.permission.resource}:${g.permission.action}:${g.scope}`);
    expect(bySlug.owner?.sort()).toEqual(['plan:read:all', 'support_access:manage:all', 'support_access:read:all']);
    expect(bySlug.admin).toEqual(['plan:read:all']);
    expect(bySlug.doctor).toBeUndefined();
  });
});
