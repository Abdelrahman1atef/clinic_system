import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * 053 phase 1b (MVP v1.51 §7, §20 note (f), §28 RX16, RX18, RX21): the `prescriptions_speed` migration replayed on an organisation
 * as it was before the upgrade — after the 1a data step, the Receptionist gets Prescriptions Print (today's issued prescriptions,
 * narrowed by the service) so the organisation's grants equal config/permissions.ts; patients with allergies become `listed`
 * (the rest stay `unknown`, a `none_known` is never touched) — twice with the same result; the new enum values sit in their own
 * migration; `prescription_sets` is under forced row-level security.
 */
const MIGRATIONS = path.join(__dirname, '../../prisma/migrations');

const migrationSql = (suffix: string): string => {
  const folder = fs.readdirSync(MIGRATIONS).find((f) => f.endsWith(suffix));
  if (!folder) throw new Error(`${suffix} migration not found`);
  return fs.readFileSync(path.join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
};

/** Everything from the first DATA STEP on, as statements — a `DO $$ … $$` block stays one statement. */
const dataStepStatements = (sql: string): string[] => {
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

const run = async (suffix: string) => {
  for (const statement of dataStepStatements(migrationSql(suffix))) await prisma.$executeRawUnsafe(statement);
};

const PAIRS = { OR: [['prescriptions', 'read'], ['prescriptions', 'write'], ['prescriptions', 'print'], ['drug_catalog', 'write']].map(([resource, action]) => ({ resource, action })) };

afterAll(disconnectDb);

describe('prescriptions_speed migration', () => {
  let ctx: SeededContext;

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

  const expected = () =>
    ({
      owner: ['drug_catalog:write:all', 'prescriptions:print:all', 'prescriptions:read:all', 'prescriptions:write:all'],
      admin: ['drug_catalog:write:all', 'prescriptions:print:all', 'prescriptions:read:all', 'prescriptions:write:all'],
      doctor: ['prescriptions:print:all', 'prescriptions:read:all', 'prescriptions:write:own'],
      assistant: ['prescriptions:print:all', 'prescriptions:read:all'],
      receptionist: ['prescriptions:print:all'],
    });

  const patient = (tag: string, data: { allergies?: string[]; allergy_status?: 'unknown' | 'none_known' | 'listed' }) =>
    prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-SPEED-${tag}`, first_name: tag, last_name: 'Patient', phone: `+9665000071${String(tag.length).padStart(2, '0')}`, ...data },
    });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('gives the Receptionist Prescriptions Print after the 1a step, so the grants equal config/permissions.ts (custom roles none)', async () => {
    await prisma.permission.deleteMany({ where: PAIRS });
    await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Front desk lead', slug: 'front_desk_lead' } });
    await run('_prescriptions');
    expect((await grantsOf()).receptionist).toBeUndefined();
    await run('_prescriptions_speed');
    const grants = await grantsOf();
    expect(grants).toEqual(expected());
    expect(grants.receptionist).toEqual(['prescriptions:print:all']);
    expect(grants.front_desk_lead).toBeUndefined();
  });

  it('backfills the allergy status: allergies → listed, none → unknown, an answered "none known" kept; idempotent', async () => {
    const withAllergies = await patient('ALG', { allergies: ['Penicillin / البنسلين'] });
    const without = await patient('NONE', { allergies: [] });
    const said = await patient('SAID', { allergies: [], allergy_status: 'none_known' });
    // As the previous release left them: every row `unknown` (the column's default).
    await prisma.patient.updateMany({ where: { id: { in: [withAllergies.id, without.id] } }, data: { allergy_status: 'unknown' } });
    await run('_prescriptions_speed');
    await run('_prescriptions_speed');
    const status = async (id: string) => (await prisma.patient.findUniqueOrThrow({ where: { id } })).allergy_status;
    expect(await status(withAllergies.id)).toBe('listed');
    expect(await status(without.id)).toBe('unknown');
    expect(await status(said.id)).toBe('none_known');
  });

  it('keeps the new message enum values in their own migration and marks the backfill rollback-safe', () => {
    const enums = migrationSql('_prescriptions_speed_enum');
    expect(enums).toMatch(/rollback-safe:/);
    expect(enums).toMatch(/ALTER TYPE "MessageTemplateType" ADD VALUE IF NOT EXISTS 'prescription'/);
    expect(enums).toMatch(/ALTER TYPE "MessageRelatedType" ADD VALUE IF NOT EXISTS 'prescription'/);
    const speed = migrationSql('_prescriptions_speed');
    expect(speed).not.toMatch(/ADD VALUE/);
    expect(speed).toMatch(/rollback-safe: additive column, backfill only/);
  });

  it('forces row-level security on prescription_sets and adds the patient columns with their defaults', async () => {
    const [table] = await prisma.$queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'prescription_sets' AND relnamespace = 'public'::regnamespace`;
    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const fresh = await patient('FRESH', {});
    expect(await prisma.patient.findUniqueOrThrow({ where: { id: fresh.id } })).toMatchObject({
      allergy_status: 'unknown', pregnancy_status: null, pregnancy_status_on: null, pregnancy_due_on: null,
    });
  });
});
