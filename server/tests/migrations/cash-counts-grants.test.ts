import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * v1.63.13 (MVP §12 rule 47, §20): the `cash_counts` migration - its data steps replayed on an organisation as it was before the upgrade (the four permission pairs and the system
 * roles' grants, the same result twice, custom roles untouched) and the table's own CHECKs, which keep a count honest whatever wrote it.
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_cash_counts'));
  if (!folder) throw new Error('cash_counts migration not found');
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

describe('cash_counts migration', () => {
  let ctx: SeededContext;

  const grantsOf = async (action: string) => {
    const rows = await prisma.rolePermission.findMany({
      where: { permission: { resource: 'cash_counts', action }, role: { organization_id: ctx.organizationId } },
      select: { scope: true, role: { select: { slug: true } } },
    });
    return Object.fromEntries(rows.map((r) => [r.role.slug, r.scope]));
  };
  const snapshot = async () =>
    (await prisma.rolePermission.findMany({ where: { role: { organization_id: ctx.organizationId } }, select: { role_id: true, scope: true, permission: { select: { resource: true, action: true } } } }))
      .map((r) => `${r.role_id}:${r.permission.resource}:${r.permission.action}:${r.scope}`)
      .sort();

  /** The organisation as it was before: no cash_counts permission at all. */
  const beforeUpgrade = () => prisma.permission.deleteMany({ where: { resource: 'cash_counts' } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('adds the four permissions and gives the system roles what config/permissions.ts gives them', async () => {
    await beforeUpgrade();
    expect(await prisma.permission.count({ where: { resource: 'cash_counts' } })).toBe(0);
    await runDataSteps();
    expect(await prisma.permission.count({ where: { resource: 'cash_counts' } })).toBe(4);
    for (const action of ['read', 'record', 'review', 'void']) {
      const expected = Object.fromEntries(
        SYSTEM_ROLE_SLUGS.flatMap((slug) => DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'cash_counts' && g.action === action).map((g) => [slug, g.scope]))
      );
      expect(await grantsOf(action)).toEqual(expected);
    }
    expect(await grantsOf('read')).toEqual({ owner: 'all', admin: 'all', accountant: 'all', doctor: 'own', assistant: 'own', receptionist: 'own' });
    expect(await grantsOf('void')).toEqual({ owner: 'all' });
  });

  it('runs twice with the same result and gives a custom role nothing', async () => {
    await beforeUpgrade();
    const custom = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'cash-custom', slug: 'cash-custom' } });
    await runDataSteps();
    const once = await snapshot();
    await runDataSteps();
    expect(await snapshot()).toEqual(once);
    expect(await prisma.rolePermission.count({ where: { role_id: custom.id } })).toBe(0);
  });

  describe('the table keeps a count honest', () => {
    const insert = (over: Record<string, string | number | boolean | Date | null>) => {
      const row = {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, cashier_id: ctx.userId, counted_by: ctx.userId, counted_at: new Date('2026-11-06T08:00:00Z'),
        is_baseline: true, counted_amount: '10.000', handed_over_amount: '4.000', float_amount: '6.000', ...over,
      };
      return prisma.cashCount.create({ data: row as never });
    };

    it('accepts a baseline with nothing compared and a counted period with every figure', async () => {
      await insert({});
      await insert({ is_baseline: false, period_from: new Date('2026-11-05T08:00:00Z'), opening_amount: '5.000', cash_received: '10.000', cash_refunded: '0.000', expected_amount: '15.000', difference: '-5.000' });
    });

    it('refuses a hand-over above the count, a wrong float and a baseline that compares', async () => {
      await expect(insert({ handed_over_amount: '11.000', float_amount: '-1.000' })).rejects.toThrow();
      await expect(insert({ float_amount: '5.000' })).rejects.toThrow();
      await expect(insert({ expected_amount: '10.000' })).rejects.toThrow();
    });

    it('refuses a count with a wrong difference or a missing figure', async () => {
      const full = { is_baseline: false, period_from: new Date('2026-11-05T08:00:00Z'), opening_amount: '0.000', cash_received: '10.000', cash_refunded: '0.000', expected_amount: '10.000' };
      await expect(insert({ ...full, difference: '1.000' })).rejects.toThrow();
      await expect(insert({ ...full, difference: null })).rejects.toThrow();
      await expect(insert({ ...full, difference: '0.000', period_from: null })).rejects.toThrow();
    });

    it('refuses a review on a baseline or a balanced count, a review without its note and a void without its reason', async () => {
      await expect(insert({ resolution: 'accepted', resolved_at: new Date(), resolution_note: 'Fine' })).rejects.toThrow();
      const balanced = { is_baseline: false, period_from: new Date('2026-11-05T08:00:00Z'), opening_amount: '0.000', cash_received: '10.000', cash_refunded: '0.000', expected_amount: '10.000', difference: '0.000' };
      await expect(insert({ ...balanced, resolution: 'accepted', resolved_at: new Date(), resolution_note: 'Fine' })).rejects.toThrow();
      const short = { ...balanced, expected_amount: '15.000', difference: '-5.000' };
      await expect(insert({ ...short, resolution: 'accepted', resolved_at: new Date() })).rejects.toThrow();
      await expect(insert({ ...short, resolution: 'accepted', resolved_at: new Date(), resolution_note: 'x' })).rejects.toThrow();
      await insert({ ...short, resolution: 'accepted', resolved_at: new Date(), resolution_note: 'Accepted by the clinic' });
      await expect(insert({ voided_at: new Date() })).rejects.toThrow();
      await insert({ voided_at: new Date(), void_reason: 'Miscounted' });
    });
  });
});
