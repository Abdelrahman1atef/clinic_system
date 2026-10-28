import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * 050 (MVP v1.48 §20 data step, FR-011): the `reception_money` migration's data steps, replayed on an organisation as it was
 * before the upgrade — the `income:read` permission, its system defaults, custom roles that read invoices, the system
 * Receptionist's Payments Read narrowed to (a) — twice, with the same result; and its rollback.
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_reception_money'));
  if (!folder) throw new Error('reception_money migration not found');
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

const ROLLBACK = fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261029110000_reception_money.sql'), 'utf8');
const rollbackStatements = ROLLBACK.split(/^-- @@$/m).map((s) => s.trim()).filter((s) => s.replace(/^--.*$/gm, '').trim().length > 0);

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

describe('reception_money data steps', () => {
  let ctx: SeededContext;

  const permissionId = async (resource: string, action: string) =>
    (await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource, action } } })).id;

  /** The organisation's grants of one pair, as `slug → scope`. */
  const grantsOf = async (resource: string, action: string, db: typeof prisma = prisma) => {
    const rows = await db.rolePermission.findMany({
      where: { permission: { resource, action }, role: { organization_id: ctx.organizationId } },
      select: { scope: true, role: { select: { slug: true } } },
    });
    return Object.fromEntries(rows.map((r) => [r.role.slug, r.scope]));
  };

  /** Every grant of the organisation, sorted — to compare two replays. */
  const snapshot = async () =>
    (
      await prisma.rolePermission.findMany({
        where: { role: { organization_id: ctx.organizationId } },
        select: { role_id: true, scope: true, permission: { select: { resource: true, action: true } } },
      })
    )
      .map((r) => `${r.role_id}:${r.permission.resource}:${r.permission.action}:${r.scope}`)
      .sort();

  /** The organisation as it was before 050: no `income:read` at all and the system Receptionist reading every payment. */
  const beforeUpgrade = async () => {
    await prisma.permission.deleteMany({ where: { resource: 'income', action: 'read' } });
    const paymentsRead = await permissionId('payments', 'read');
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: paymentsRead } },
      update: { scope: 'all' },
      create: { role_id: ctx.roles.receptionist, permission_id: paymentsRead, scope: 'all' },
    });
  };

  const customRole = async (slug: string, grants: [resource: string, action: string, scope: 'all' | 'own' | 'summary' | 'financial'][]) => {
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: slug, slug } });
    for (const [resource, action, scope] of grants) {
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: await permissionId(resource, action), scope } });
    }
    return role.id;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('adds the permission and gives the system Owner, Admin and Accountant `all`, the Doctor (a) — as config/permissions.ts does', async () => {
    await beforeUpgrade();
    expect(await prisma.permission.count({ where: { resource: 'income', action: 'read' } })).toBe(0);
    await runDataSteps();
    expect(await prisma.permission.count({ where: { resource: 'income', action: 'read' } })).toBe(1);
    const system = await grantsOf('income', 'read');
    expect(system).toEqual({ owner: 'all', admin: 'all', accountant: 'all', doctor: 'own' });
    const expected = Object.fromEntries(
      SYSTEM_ROLE_SLUGS.flatMap((slug) => DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'income' && g.action === 'read').map((g) => [slug, g.scope]))
    );
    expect(system).toEqual(expected);
  });

  it('narrows the system Receptionist Payments Read from all to (a)', async () => {
    await beforeUpgrade();
    expect((await grantsOf('payments', 'read')).receptionist).toBe('all');
    await runDataSteps();
    const after = await grantsOf('payments', 'read');
    expect(after.receptionist).toBe('own');
    // The other holders keep theirs.
    expect(after).toMatchObject({ owner: 'all', admin: 'all', accountant: 'all' });
    expect(DEFAULT_ROLE_GRANTS.receptionist.find((g) => g.resource === 'payments' && g.action === 'read')?.scope).toBe('own');
  });

  it('leaves a Receptionist grant the Owner already changed alone: removed stays removed, narrowed stays narrowed', async () => {
    await beforeUpgrade();
    const paymentsRead = await permissionId('payments', 'read');
    await prisma.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: paymentsRead } } });
    await runDataSteps();
    expect((await grantsOf('payments', 'read')).receptionist).toBeUndefined();

    await prisma.rolePermission.create({ data: { role_id: ctx.roles.receptionist, permission_id: paymentsRead, scope: 'own' } });
    await runDataSteps();
    expect((await grantsOf('payments', 'read')).receptionist).toBe('own');
  });

  it('gives custom roles that read invoices Income Read at the matching scope; others get none; their Payments Read is kept', async () => {
    await beforeUpgrade();
    await customRole('front_office', [['invoices', 'read', 'all'], ['payments', 'read', 'all']]);
    await customRole('junior_doctor', [['invoices', 'read', 'summary']]);
    await customRole('clerk', [['patients', 'read', 'all']]);
    await runDataSteps();
    const income = await grantsOf('income', 'read');
    expect(income.front_office).toBe('all');
    expect(income.junior_doctor).toBe('own');
    expect(income.clerk).toBeUndefined();
    // A custom role copied from the Receptionist keeps `all` until the Owner edits it (owner decision D5).
    expect((await grantsOf('payments', 'read')).front_office).toBe('all');
  });

  it('is idempotent: a second run changes nothing', async () => {
    await beforeUpgrade();
    await runDataSteps();
    const first = await snapshot();
    await runDataSteps();
    expect(await snapshot()).toEqual(first);
  });

  it('the rollback puts the Receptionist back on `all` and removes every Income Read grant and the permission', async () => {
    await beforeUpgrade();
    await runDataSteps();
    await replayRollback(async (tx) => {
      expect((await grantsOf('payments', 'read', tx)).receptionist).toBe('all');
      expect(await grantsOf('income', 'read', tx)).toEqual({});
      expect(await tx.permission.count({ where: { resource: 'income', action: 'read' } })).toBe(0);
    });
    // Undone: the upgraded grants are back.
    expect((await grantsOf('payments', 'read')).receptionist).toBe('own');
  });
});
