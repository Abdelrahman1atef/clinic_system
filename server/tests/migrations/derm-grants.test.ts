import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/** 038 (MVP v1.34 §27): the `dermatology_module` migration's data steps, replayed — grants, plans, flag, registry entry. */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_dermatology_module'));
  if (!folder) throw new Error('dermatology_module migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** Everything from DATA STEP 1 on, split into statements without comment lines. */
const dataStepStatements = (): string[] => {
  const sql = migrationSql();
  const start = sql.lastIndexOf('\n', sql.indexOf('DATA STEP 1'));
  return sql
    .slice(start)
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
};

const runDataSteps = async () => {
  for (const statement of dataStepStatements()) await prisma.$executeRawUnsafe(statement);
};

const DERM = { OR: ['read', 'write', 'observe'].map((action) => ({ resource: 'derm_chart', action })) };

const grantsOf = async (organizationId: string) => {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { organization_id: organizationId }, permission: DERM },
    include: { role: { select: { slug: true } }, permission: { select: { action: true } } },
  });
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.role.slug] ??= []).push(r.permission.action);
  for (const slug of Object.keys(out)) out[slug].sort();
  return out;
};

const expected = () =>
  Object.fromEntries(
    SYSTEM_ROLE_SLUGS.map((slug) => [slug, DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'derm_chart').map((g) => g.action).sort()] as const).filter(([, actions]) => actions.length > 0),
  );

afterAll(disconnectDb);

describe('dermatology_module data steps', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('grants derm_chart per §27.5 to existing system roles, once', async () => {
    await prisma.rolePermission.deleteMany({ where: { role: { organization_id: ctx.organizationId }, permission: DERM } });
    expect(await grantsOf(ctx.organizationId)).toEqual({});
    await runDataSteps();
    await runDataSteps();
    expect(await grantsOf(ctx.organizationId)).toEqual(expected());
    expect(expected()).toEqual({ owner: ['observe', 'read', 'write'], admin: ['observe', 'read', 'write'], doctor: ['observe', 'read', 'write'], assistant: ['observe', 'read'] });
  });

  it('adds derm.chart to every plan once and switches its flag on', async () => {
    await prisma.$executeRawUnsafe(`UPDATE "plans" SET "module_keys" = array_remove("module_keys", 'derm.chart')`);
    await prisma.featureFlag.deleteMany({ where: { key: 'derm.chart' } });
    await runDataSteps();
    await runDataSteps();
    const plans = await prisma.plan.findMany({ select: { module_keys: true } });
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.every((p) => p.module_keys.filter((k) => k === 'derm.chart').length === 1)).toBe(true);
    expect(await prisma.featureFlag.findUnique({ where: { key: 'derm.chart' } })).toMatchObject({ default_enabled: true });
  });

  it('moves a still-requested Dermatology entry to beta with its coverage, and leaves an edited one alone', async () => {
    await prisma.specialty.deleteMany({ where: { slug: 'dermatology' } });
    const requested = await prisma.specialty.create({ data: { slug: 'dermatology', name: 'Dermatology', name_ar: 'الأمراض الجلدية', status: 'requested', module_keys: [] } });
    await runDataSteps();
    const moved = await prisma.specialty.findUniqueOrThrow({ where: { id: requested.id } });
    expect(moved).toMatchObject({ status: 'beta', module_keys: ['derm.chart'] });
    expect((moved.coverage as unknown[]).length).toBe(5);
    expect(moved.summary).toMatch(/early access/i);
    expect(await prisma.specialtyStatusChange.count({ where: { specialty_id: requested.id, from_status: 'requested', to_status: 'beta' } })).toBe(1);

    // An operator moved it on (or wrote their own coverage): a later replay changes nothing.
    await prisma.specialty.update({ where: { id: requested.id }, data: { status: 'planned', summary: 'Operator text' } });
    await runDataSteps();
    expect(await prisma.specialty.findUniqueOrThrow({ where: { id: requested.id } })).toMatchObject({ status: 'planned', summary: 'Operator text' });
    expect(await prisma.specialtyStatusChange.count({ where: { specialty_id: requested.id } })).toBe(1);
  });
});
