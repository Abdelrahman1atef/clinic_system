import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * 053 (MVP v1.51 §20 data step, §28 RX1): the `prescriptions` migration's data steps replayed on an organisation as it was before
 * the upgrade — the four permission pairs and the system roles' grants (as config/permissions.ts gives a new clinic: no
 * Receptionist print in phase 1a), `core.prescriptions` on every plan once, its global flag on — twice with the same result; and
 * the four tables under forced row-level security.
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_prescriptions'));
  if (!folder) throw new Error('prescriptions migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** Everything from the first DATA STEP on, as statements — a `DO $$ … $$` block stays one statement. */
const dataStepStatements = (): string[] => {
  const sql = migrationSql();
  const body = sql
    .slice(sql.lastIndexOf('\n', sql.indexOf('DATA STEP')))
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  const out: string[] = [];
  let current = '';
  let inBlock = false;
  for (const line of body.split('\n')) {
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBlock = !inBlock;
    if (!inBlock && line.trimEnd().endsWith(';')) {
      if (current.trim()) out.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
};

const runDataSteps = async () => {
  for (const statement of dataStepStatements()) await prisma.$executeRawUnsafe(statement);
};

const PAIRS = { OR: [['prescriptions', 'read'], ['prescriptions', 'write'], ['prescriptions', 'print'], ['drug_catalog', 'write']].map(([resource, action]) => ({ resource, action })) };

afterAll(disconnectDb);

describe('prescriptions migration', () => {
  let ctx: SeededContext;

  /** The organisation's grants of the four pairs, as `slug → ['resource:action:scope', …]`. */
  const grantsOf = async () => {
    const rows = await prisma.rolePermission.findMany({
      where: { role: { organization_id: ctx.organizationId }, permission: PAIRS },
      select: { scope: true, role: { select: { slug: true } }, permission: { select: { resource: true, action: true } } },
    });
    const out: Record<string, string[]> = {};
    for (const r of rows) (out[r.role.slug] ??= []).push(`${r.permission.resource}:${r.permission.action}:${r.scope}`);
    for (const slug of Object.keys(out)) out[slug].sort();
    return out;
  };

  // Phase 1b gave the Receptionist Prescriptions Print in config/permissions.ts and in its own migration (`…_prescriptions_speed`,
  // tests/migrations/prescriptions-speed.test.ts) — this 1a data step grants everything else.
  const expected = () =>
    Object.fromEntries(
      SYSTEM_ROLE_SLUGS.filter((slug) => slug !== 'receptionist').map((slug) => [
        slug,
        DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'prescriptions' || g.resource === 'drug_catalog').map((g) => `${g.resource}:${g.action}:${g.scope}`).sort(),
      ] as const).filter(([, grants]) => grants.length > 0),
    );

  /** The organisation as it was before 053: none of the four pairs. */
  const beforeUpgrade = () => prisma.permission.deleteMany({ where: PAIRS });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('adds the pairs and grants them to the system roles as config/permissions.ts does — no Receptionist yet (phase 1b)', async () => {
    await beforeUpgrade();
    expect(await grantsOf()).toEqual({});
    await runDataSteps();
    expect(await prisma.permission.count({ where: PAIRS })).toBe(4);
    expect(await grantsOf()).toEqual(expected());
    expect(expected()).toEqual({
      owner: ['drug_catalog:write:all', 'prescriptions:print:all', 'prescriptions:read:all', 'prescriptions:write:all'],
      admin: ['drug_catalog:write:all', 'prescriptions:print:all', 'prescriptions:read:all', 'prescriptions:write:all'],
      doctor: ['prescriptions:print:all', 'prescriptions:read:all', 'prescriptions:write:own'],
      assistant: ['prescriptions:print:all', 'prescriptions:read:all'],
    });
  });

  it('gives custom roles none (the Owner grants it in Roles)', async () => {
    await beforeUpgrade();
    await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Senior doctor', slug: 'senior_doctor' } });
    await runDataSteps();
    expect((await grantsOf()).senior_doctor).toBeUndefined();
  });

  it('is idempotent, puts core.prescriptions on every plan once and switches its flag on', async () => {
    await beforeUpgrade();
    await prisma.$executeRawUnsafe(`UPDATE "plans" SET "module_keys" = array_remove("module_keys", 'core.prescriptions')`);
    await prisma.featureFlag.deleteMany({ where: { key: 'core.prescriptions' } });
    await runDataSteps();
    const first = await grantsOf();
    await runDataSteps();
    expect(await grantsOf()).toEqual(first);
    const plans = await prisma.plan.findMany({ select: { module_keys: true } });
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.every((p) => p.module_keys.filter((k) => k === 'core.prescriptions').length === 1)).toBe(true);
    expect(await prisma.featureFlag.findUnique({ where: { key: 'core.prescriptions' } })).toMatchObject({ default_enabled: true });
  });

  it('forces row-level security on the four tables and gives existing clinics A5 paper', async () => {
    const tables = await prisma.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relname IN ('drug_catalog_items', 'prescriptions', 'prescription_items', 'prescription_diagnoses') AND relnamespace = 'public'::regnamespace`;
    expect(tables).toHaveLength(4);
    expect(tables.every((t) => t.relrowsecurity && t.relforcerowsecurity)).toBe(true);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).prescription_paper_size).toBe('a5');
  });

  it('keeps the new text-suggestion kinds in their own migration (enum values cannot be used where they are added)', () => {
    const dir = path.join(__dirname, '../../prisma/migrations');
    const folder = fs.readdirSync(dir).find((f) => f.endsWith('_prescriptions_enum'));
    expect(folder).toBeDefined();
    const sql = fs.readFileSync(path.join(dir, folder!, 'migration.sql'), 'utf8');
    expect(sql).toMatch(/rollback-safe:/);
    expect(sql).toMatch(/ADD VALUE IF NOT EXISTS 'prescription_instructions'/);
    expect(migrationSql()).not.toMatch(/ADD VALUE/);
  });
});
