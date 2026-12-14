import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * v1.63.14 (MVP §29, §20): the `visit_documents` migration - its data steps replayed on an organisation as it was before the upgrade (the five permission pairs and the system roles'
 * grants, the same result twice, custom roles untouched), the tables' own CHECKs, and the promise that the sick leave is not in the schema (no leave or rest column, one kind).
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_visit_documents'));
  if (!folder) throw new Error('visit_documents migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** Everything from the first DATA STEP on, as statements - a `DO $$ ... $$` block stays one statement. */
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

afterAll(disconnectDb);

describe('visit_documents migration', () => {
  let ctx: SeededContext;

  const grantsOf = async (action: string) => {
    const rows = await prisma.rolePermission.findMany({
      where: { permission: { resource: 'visit_documents', action }, role: { organization_id: ctx.organizationId } },
      select: { scope: true, role: { select: { slug: true } } },
    });
    return Object.fromEntries(rows.map((r) => [r.role.slug, r.scope]));
  };
  const snapshot = async () =>
    (await prisma.rolePermission.findMany({ where: { role: { organization_id: ctx.organizationId } }, select: { role_id: true, scope: true, permission: { select: { resource: true, action: true } } } }))
      .map((r) => `${r.role_id}:${r.permission.resource}:${r.permission.action}:${r.scope}`)
      .sort();

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('adds the five permissions and gives the system roles what config/permissions.ts gives them', async () => {
    await prisma.permission.deleteMany({ where: { resource: 'visit_documents' } });
    expect(await prisma.permission.count({ where: { resource: 'visit_documents' } })).toBe(0);
    await runDataSteps();
    expect(await prisma.permission.count({ where: { resource: 'visit_documents' } })).toBe(5);
    for (const action of ['read', 'write', 'print', 'wording', 'confirm']) {
      const expected = Object.fromEntries(
        SYSTEM_ROLE_SLUGS.flatMap((slug) => DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'visit_documents' && g.action === action).map((g) => [slug, g.scope]))
      );
      expect(await grantsOf(action)).toEqual(expected);
    }
    expect(await grantsOf('confirm')).toEqual({ owner: 'all' });
    expect(await grantsOf('print')).toEqual({ owner: 'all', admin: 'all', assistant: 'all', receptionist: 'all', doctor: 'own' });
  });

  it('runs twice with the same result and gives a custom role nothing', async () => {
    await prisma.permission.deleteMany({ where: { resource: 'visit_documents' } });
    const custom = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'vd-custom', slug: 'vd-custom' } });
    await runDataSteps();
    const once = await snapshot();
    await runDataSteps();
    expect(await snapshot()).toEqual(once);
    expect(await prisma.rolePermission.count({ where: { role_id: custom.id } })).toBe(0);
  });

  it('supports a non-statutory rest recommendation without adding sick leave or verification fields', async () => {
    const kinds = await prisma.$queryRaw<{ enumlabel: string }[]>`SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'VisitDocumentKind'`;
    expect(kinds.map((k) => k.enumlabel)).toEqual(['medical_report', 'medical_rest_recommendation']);
    const templateKinds = await prisma.$queryRaw<{ enumlabel: string }[]>`SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'VisitDocumentTemplateKind' ORDER BY e.enumlabel`;
    expect(templateKinds.map((k) => k.enumlabel)).toEqual(['medical_report', 'review_notice']);
    const columns = await prisma.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name IN ('visit_documents', 'visit_document_templates')`;
    expect(columns.length).toBeGreaterThan(10);
    expect(columns.map((c) => c.column_name).filter((name) => /rest|leave|verification|qr/i.test(name)).sort()).toEqual([
      'rest_end', 'rest_letterhead', 'rest_start', 'rest_template_snapshot',
    ]);
    expect(columns.map((c) => c.column_name).filter((name) => /sick_leave|statutory|verification|qr/i.test(name))).toEqual([]);
  });

  describe('the table keeps a report honest', () => {
    let encounterId: string;
    let patientId: string;

    beforeAll(async () => {
      patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-VDM-1', first_name: 'Mig', last_name: 'Patient', phone: '+966500009901' } })).id;
      encounterId = (
        await prisma.encounter.create({
          data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: 'E-VDM-1', encounter_date: new Date(), status: 'in_progress' },
        })
      ).id;
    });

    const insert = (over: Record<string, string | boolean | Date | null>) =>
      prisma.visitDocument.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, encounter_id: encounterId, kind: 'medical_report', status: 'issued', number: `MR-2026-${Math.floor(Math.random() * 99999).toString().padStart(5, '0')}`,
          issued_at: new Date(), issued_by: ctx.userId, issuer_name: 'Dr Test', issuer_license: 'LIC-1', body_en: 'A statement long enough to be a medical report.', ...over,
        } as never,
      });

    it('accepts an issued report and a cancelled one with its reason', async () => {
      await insert({});
      await insert({ status: 'cancelled', cancelled_at: new Date(), cancel_reason: 'Wrong visit' });
    });

    it('refuses a number that is not a medical report\'s, a report with no text, and a cancel without its reason or on an issued report', async () => {
      await expect(insert({ number: 'SL-2026-00001' })).rejects.toThrow();
      await expect(insert({ body_en: null, body_ar: null })).rejects.toThrow();
      await expect(insert({ status: 'cancelled', cancelled_at: new Date() })).rejects.toThrow();
      await expect(insert({ status: 'cancelled', cancelled_at: new Date(), cancel_reason: 'x' })).rejects.toThrow();
      await expect(insert({ cancelled_at: new Date(), cancel_reason: 'Issued but marked' })).rejects.toThrow();
    });

    it('refuses a number used twice in the organisation', async () => {
      await insert({ number: 'MR-2026-90001' });
      await expect(insert({ number: 'MR-2026-90001' })).rejects.toThrow();
    });
  });
});
