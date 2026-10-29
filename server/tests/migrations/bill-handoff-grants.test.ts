import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/**
 * 052 (MVP v1.50 §20 data step, §19): the `bill_handoff` migration — its data steps replayed on an organisation as it was before
 * the upgrade (the `invoices:send` permission, the system Owner and Admin `all`, the system Doctor (a), nobody else) twice with the
 * same result; the draft index that replaced the live one; no organisation row rewritten (an existing clinic keeps no limit on free
 * follow-ups); and its rollback.
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_bill_handoff'));
  if (!folder) throw new Error('bill_handoff migration not found');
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

const ROLLBACK = fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261029130000_bill_handoff.sql'), 'utf8');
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

const indexNames = async (db: typeof prisma = prisma) =>
  (await db.$queryRaw<{ indexname: string }[]>`SELECT indexname FROM pg_indexes WHERE tablename = 'invoices'`).map((r) => r.indexname);

afterAll(disconnectDb);

describe('bill_handoff migration', () => {
  let ctx: SeededContext;

  /** The organisation's grants of one pair, as `slug → scope`. */
  const grantsOf = async (db: typeof prisma = prisma) => {
    const rows = await db.rolePermission.findMany({
      where: { permission: { resource: 'invoices', action: 'send' }, role: { organization_id: ctx.organizationId } },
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

  /** The organisation as it was before 052: no `invoices:send` at all. */
  const beforeUpgrade = () => prisma.permission.deleteMany({ where: { resource: 'invoices', action: 'send' } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('adds the permission and gives the system Owner and Admin `all`, the Doctor (a) — as config/permissions.ts does', async () => {
    await beforeUpgrade();
    expect(await prisma.permission.count({ where: { resource: 'invoices', action: 'send' } })).toBe(0);
    await runDataSteps();
    expect(await prisma.permission.count({ where: { resource: 'invoices', action: 'send' } })).toBe(1);
    const system = await grantsOf();
    expect(system).toEqual({ owner: 'all', admin: 'all', doctor: 'own' });
    const expected = Object.fromEntries(
      SYSTEM_ROLE_SLUGS.flatMap((slug) => DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'invoices' && g.action === 'send').map((g) => [slug, g.scope]))
    );
    expect(system).toEqual(expected);
  });

  it('gives custom roles none, whatever they hold (the Owner grants it in Roles)', async () => {
    await beforeUpgrade();
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Senior doctor', slug: 'senior_doctor' } });
    const encountersUpdate = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'encounters', action: 'update' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: encountersUpdate.id, scope: 'all' } });
    await runDataSteps();
    expect((await grantsOf()).senior_doctor).toBeUndefined();
  });

  it('is idempotent: a second run changes nothing', async () => {
    await beforeUpgrade();
    await runDataSteps();
    const first = await snapshot();
    await runDataSteps();
    expect(await snapshot()).toEqual(first);
  });

  it('keeps at most one draft per visit (the draft index) instead of one live invoice, and rewrites no organisation row', async () => {
    const names = await indexNames();
    expect(names).toEqual(expect.arrayContaining(['invoices_encounter_draft_key', 'invoices_encounter_id_idx']));
    expect(names).not.toContain('invoices_encounter_live_key');
    // An existing clinic keeps no limit (NULL): the migration has no UPDATE of organisations and the column no default.
    expect(migrationSql()).not.toMatch(/UPDATE\s+"organizations"/i);
    expect(migrationSql()).toMatch(/ADD COLUMN "free_follow_ups" SMALLINT;/);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).free_follow_ups).toBeNull();
  });

  it('refuses an allowance outside 1–20 in the database too', async () => {
    await expect(prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: 21 } })).rejects.toThrow();
    await expect(prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: 0 } })).rejects.toThrow();
  });

  it('the rollback removes every Invoices Send grant and the permission, and puts the live index back', async () => {
    await beforeUpgrade();
    await runDataSteps();
    await replayRollback(async (tx) => {
      expect(await grantsOf(tx)).toEqual({});
      expect(await tx.permission.count({ where: { resource: 'invoices', action: 'send' } })).toBe(0);
      const names = await indexNames(tx);
      expect(names).toContain('invoices_encounter_live_key');
      expect(names).not.toContain('invoices_encounter_draft_key');
    });
    // Undone: the upgraded grants are back.
    expect(await grantsOf()).toEqual({ owner: 'all', admin: 'all', doctor: 'own' });
  });
});
