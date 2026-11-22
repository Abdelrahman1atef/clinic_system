import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * v1.63.8 (MVP §12 rule 44, §19, §20): the `paid_services_locked` migration - its data steps replayed on an organisation as it was before the upgrade (the
 * `invoices:request_return` permission, the system Owner, Admin, Accountant and Receptionist `all`, the Doctor (a), custom roles that hold Invoices Update or Create with
 * the same scope, nobody else) twice with the same result; the table's checks, its one-open-request index and its two row-level security policies; and its rollback.
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_paid_services_locked'));
  if (!folder) throw new Error('paid_services_locked migration not found');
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

// 066: invoice_settlements points at procedure_return_requests, so its rollback runs first (the later migration is undone first).
const ROLLBACK = [
  fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261122110000_invoice_settlements.sql'), 'utf8'),
  fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261106100000_paid_services_locked.sql'), 'utf8'),
].join('\n');
const rollbackStatements = ROLLBACK.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
  .split(/;\s*\n/)
  .map((s) => s.trim())
  .filter((s) => s.length > 0)
  .map((s) => `${s};`);

class Rollback extends Error {}

/** Runs the rollback, lets `check` look at the result, then undoes everything (PostgreSQL DDL is transactional). */
const replayRollback = async (check: (tx: typeof prisma) => Promise<void>) => {
  await expect(
    prisma.$transaction(
      async (tx) => {
        for (const statement of rollbackStatements) await tx.$executeRawUnsafe(statement);
        await check(tx as unknown as typeof prisma);
        throw new Rollback('undo');
      },
      { timeout: 60_000 }
    )
  ).rejects.toBeInstanceOf(Rollback);
};

afterAll(disconnectDb);

describe('paid_services_locked migration', () => {
  let ctx: SeededContext;

  /** The organisation's grants of the pair, as `slug → scope`. */
  const grantsOf = async (db: typeof prisma = prisma) => {
    const rows = await db.rolePermission.findMany({
      where: { permission: { resource: 'invoices', action: 'request_return' }, role: { organization_id: ctx.organizationId } },
      select: { scope: true, role: { select: { slug: true } } },
    });
    return Object.fromEntries(rows.map((r) => [r.role.slug, r.scope]));
  };

  /** Every grant of the organisation, sorted - to compare two replays. */
  const snapshot = async () =>
    (
      await prisma.rolePermission.findMany({
        where: { role: { organization_id: ctx.organizationId } },
        select: { role_id: true, scope: true, permission: { select: { resource: true, action: true } } },
      })
    )
      .map((r) => `${r.role_id}:${r.permission.resource}:${r.permission.action}:${r.scope}`)
      .sort();

  /** The organisation as it was before the upgrade: no `invoices:request_return` at all. */
  const beforeUpgrade = () => prisma.permission.deleteMany({ where: { resource: 'invoices', action: 'request_return' } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('adds the permission and gives the system roles what config/permissions.ts gives them', async () => {
    await beforeUpgrade();
    expect(await prisma.permission.count({ where: { resource: 'invoices', action: 'request_return' } })).toBe(0);
    await runDataSteps();
    expect(await prisma.permission.count({ where: { resource: 'invoices', action: 'request_return' } })).toBe(1);
    const system = await grantsOf();
    expect(system).toEqual({ owner: 'all', admin: 'all', accountant: 'all', receptionist: 'all', doctor: 'own' });
    const expected = Object.fromEntries(
      SYSTEM_ROLE_SLUGS.flatMap((slug) => DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'invoices' && g.action === 'request_return').map((g) => [slug, g.scope]))
    );
    expect(system).toEqual(expected);
  });

  it('gives a custom role that holds Invoices Update or Create the same scope, and one that holds neither nothing', async () => {
    await beforeUpgrade();
    const holder = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Billing clerk', slug: 'billing_clerk' } });
    const neither = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Clinic aide', slug: 'clinic_aide' } });
    const create = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'create' } } });
    const encountersUpdate = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'encounters', action: 'update' } } });
    await prisma.rolePermission.create({ data: { role_id: holder.id, permission_id: create.id, scope: 'own' } });
    await prisma.rolePermission.create({ data: { role_id: neither.id, permission_id: encountersUpdate.id, scope: 'all' } });
    await runDataSteps();
    const grants = await grantsOf();
    expect(grants.billing_clerk).toBe('own');
    expect(grants.clinic_aide).toBeUndefined();
    expect(grants.assistant).toBeUndefined();
  });

  it('is idempotent: a second run changes nothing', async () => {
    await beforeUpgrade();
    await runDataSteps();
    const first = await snapshot();
    await runDataSteps();
    expect(await snapshot()).toEqual(first);
  });

  it('ends with the bare parent-tenant guard call and rewrites no invoice, credit note or procedure row', () => {
    const sql = migrationSql().trimEnd();
    expect(sql.endsWith('SELECT public.ensure_parent_tenant_guards();')).toBe(true);
    expect(sql).not.toMatch(/UPDATE\s+"(invoices|invoice_items|credit_notes|procedures)"/i);
  });

  it('keeps the table under forced row-level security with the tenant and bypass policies, and the new column on credit notes', async () => {
    const policies = await prisma.$queryRaw<{ policyname: string }[]>`SELECT policyname FROM pg_policies WHERE tablename = 'procedure_return_requests'`;
    expect(policies.map((p) => p.policyname).sort()).toEqual(['rls_bypass', 'tenant_isolation']);
    const rls = await prisma.$queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'procedure_return_requests'`;
    expect(rls[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const column = await prisma.$queryRaw<{ is_nullable: string }[]>`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'credit_notes' AND column_name = 'invoice_item_id'`;
    expect(column[0]?.is_nullable).toBe('YES');
  });

  it('keeps its rules in the database too: the checks on the reason, the amounts and the decision, and one open request per procedure', async () => {
    const checks = await prisma.$queryRaw<{ conname: string }[]>`SELECT conname FROM pg_constraint WHERE conrelid = 'procedure_return_requests'::regclass AND contype = 'c'`;
    expect(checks.map((c) => c.conname).sort()).toEqual(['procedure_return_requests_amounts_check', 'procedure_return_requests_decision_check', 'procedure_return_requests_reason_check']);
    const open = await prisma.$queryRaw<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes WHERE indexname = 'procedure_return_requests_open_key'`;
    expect(open[0].indexdef).toContain('UNIQUE');
    expect(open[0].indexdef).toContain("status = 'requested'");
  });

  it('the rollback removes every Invoices Request return grant, the permission, the table and the column', async () => {
    await beforeUpgrade();
    await runDataSteps();
    await replayRollback(async (tx) => {
      expect(await grantsOf(tx)).toEqual({});
      expect(await tx.permission.count({ where: { resource: 'invoices', action: 'request_return' } })).toBe(0);
      const table = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_class WHERE relname = 'procedure_return_requests'`;
      expect(table[0].n).toBe(0);
      const column = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'credit_notes' AND column_name = 'invoice_item_id'`;
      expect(column[0].n).toBe(0);
    });
    // Undone: the upgraded grants are back.
    // (the custom role of the second case holds Invoices Create, so it has the grant too)
    expect(await grantsOf()).toEqual({ owner: 'all', admin: 'all', accountant: 'all', receptionist: 'all', doctor: 'own', billing_clerk: 'own' });
  });
});
