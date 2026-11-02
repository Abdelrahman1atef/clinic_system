import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * 058 (MVP v1.58 §20 data step, FR-008): the `additional_cost_approval` migration's data steps replayed on an organisation as it was before
 * the upgrade - the four `additional_costs` pairs and the system roles' grants (the same as config/permissions.ts), nothing for custom roles,
 * twice with the same result - the table's hand-written checks, and the rollback.
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_additional_cost_approval'));
  if (!folder) throw new Error('additional_cost_approval migration not found');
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

const rollbackSql = () => {
  const dir = path.resolve(__dirname, '../../prisma/rollback');
  const file = fs.readdirSync(dir).find((f) => f.endsWith('_additional_cost_approval.sql'));
  if (!file) throw new Error('additional_cost_approval rollback not found');
  return fs.readFileSync(path.join(dir, file), 'utf8');
};
const rollbackStatements = () => rollbackSql().split(';\n').map((s) => s.trim()).filter((s) => s.replace(/^--.*$/gm, '').trim().length > 0);

class Rollback extends Error {}

afterAll(disconnectDb);

describe('additional_cost_approval migration', () => {
  let ctx: SeededContext;
  const ACTIONS = ['request', 'record_consent', 'approve', 'read'] as const;

  const grantsOf = async (action: string) => {
    const rows = await prisma.rolePermission.findMany({
      where: { permission: { resource: 'additional_costs', action }, role: { organization_id: ctx.organizationId } },
      select: { scope: true, role: { select: { slug: true } } },
    });
    return Object.fromEntries(rows.map((r) => [r.role.slug, r.scope]));
  };

  const snapshot = async () =>
    (
      await prisma.rolePermission.findMany({
        where: { role: { organization_id: ctx.organizationId } },
        select: { role_id: true, scope: true, permission: { select: { resource: true, action: true } } },
      })
    )
      .map((r) => `${r.role_id}:${r.permission.resource}:${r.permission.action}:${r.scope}`)
      .sort();

  /** The organisation as it was before 058: no `additional_costs` permission at all. */
  const beforeUpgrade = () => prisma.permission.deleteMany({ where: { resource: 'additional_costs' } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('adds the four pairs and gives the system roles the grants config/permissions.ts gives', async () => {
    await beforeUpgrade();
    expect(await prisma.permission.count({ where: { resource: 'additional_costs' } })).toBe(0);
    await runDataSteps();
    expect(await prisma.permission.count({ where: { resource: 'additional_costs' } })).toBe(4);
    for (const action of ACTIONS) {
      const expected = Object.fromEntries(
        SYSTEM_ROLE_SLUGS.flatMap((slug) => DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'additional_costs' && g.action === action).map((g) => [slug, g.scope]))
      );
      expect(await grantsOf(action)).toEqual(expected);
    }
  });

  it('the defaults of the owner decisions: approve is the Owner and the Accountant only; consent the Owner, Receptionist and the Doctor (a)', async () => {
    expect(await grantsOf('approve')).toEqual({ owner: 'all', accountant: 'all' });
    expect(await grantsOf('record_consent')).toEqual({ owner: 'all', receptionist: 'all', doctor: 'own' });
    expect(await grantsOf('request')).toEqual({ owner: 'all', admin: 'all', doctor: 'own' });
  });

  it('gives custom roles nothing - the Owner grants them in the role editor', async () => {
    await beforeUpgrade();
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'finance_lead', slug: 'finance_lead' } });
    const invoicesRead = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'read' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: invoicesRead.id, scope: 'all' } });
    await runDataSteps();
    for (const action of ACTIONS) expect((await grantsOf(action)).finance_lead).toBeUndefined();
  });

  it('is idempotent: a second run changes nothing', async () => {
    await beforeUpgrade();
    await runDataSteps();
    const first = await snapshot();
    await runDataSteps();
    expect(await snapshot()).toEqual(first);
  });

  describe('the table checks', () => {
    const plan = async () => {
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-MIG-${Math.random().toString(36).slice(2, 7)}`, first_name: 'Mig', last_name: 'Patient', phone: `+96650${Math.floor(1_000_000 + Math.random() * 8_999_999)}` } });
      return prisma.treatmentPlan.create({
        data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, patient_id: patient.id, provider_id: ctx.userId, plan_number: `TP-M${Math.random().toString(36).slice(2, 7)}`, title: 'Plan' },
      });
    };
    const base = async () => ({
      organization_id: ctx.organizationId, treatment_plan_id: (await plan()).id, kind: 'extra_procedure' as const, clinical_reason: 'A second tooth cracked',
      proposed_amount: '400.000', currency: 'SAR', requested_by: ctx.userId,
    });

    it('accepts a plain request and refuses a zero amount, a short reason and a half-written consent', async () => {
      await prisma.additionalCostRequest.create({ data: await base() });
      await expect(prisma.additionalCostRequest.create({ data: { ...(await base()), proposed_amount: '0' } })).rejects.toThrow();
      await expect(prisma.additionalCostRequest.create({ data: { ...(await base()), clinical_reason: 'no' } })).rejects.toThrow();
      await expect(prisma.additionalCostRequest.create({ data: { ...(await base()), consent_outcome: 'agreed' } })).rejects.toThrow();
    });

    it('a guardian consent must name the guardian; a decision needs its time', async () => {
      const consent = { consent_outcome: 'agreed' as const, consent_method: 'in_person' as const, consent_recorded_by: ctx.userId, consent_recorded_at: new Date() };
      await expect(prisma.additionalCostRequest.create({ data: { ...(await base()), ...consent, consent_given_by: 'guardian' } })).rejects.toThrow();
      await prisma.additionalCostRequest.create({ data: { ...(await base()), ...consent, consent_given_by: 'guardian', consent_giver_name: 'The father' } });
      await expect(prisma.additionalCostRequest.create({ data: { ...(await base()), financial_decision: 'approved' } })).rejects.toThrow();
    });
  });

  it('the rollback removes the table, the two link columns, the types and the permission - and everything is undone afterwards', async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          for (const statement of rollbackStatements()) await tx.$executeRawUnsafe(statement);
          const table = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'additional_cost_requests'`);
          const column = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM information_schema.columns WHERE column_name = 'additional_cost_request_id'`);
          const pairs = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM permissions WHERE resource = 'additional_costs'`);
          expect([table[0].n, column[0].n, pairs[0].n]).toEqual([0, 0, 0]);
          throw new Rollback('undo');
        },
        { timeout: 60_000 }
      )
    ).rejects.toBeInstanceOf(Rollback);
    expect(await prisma.permission.count({ where: { resource: 'additional_costs' } })).toBe(4);
  });
});
