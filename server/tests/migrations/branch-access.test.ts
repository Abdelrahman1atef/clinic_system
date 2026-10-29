import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/** 047 (MVP v1.45 §6 rule 35): the `branch_access` migration's data steps, replayed — every member's default branch, the grants. */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_branch_access'));
  if (!folder) throw new Error('branch_access migration not found');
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

afterAll(disconnectDb);

describe('branch_access data steps', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('gives every member their default branch, once', async () => {
    await prisma.userBranch.deleteMany({ where: { user_id: ctx.userId } });
    await runDataSteps();
    await runDataSteps();
    const rows = await prisma.userBranch.findMany({ where: { user_id: ctx.userId } });
    expect(rows.map((r) => [r.branch_id, r.organization_id])).toEqual([[ctx.branchId, ctx.organizationId]]);
  });

  it('grants branches:access_all to the Owner, Admin and Accountant of existing organisations, once', async () => {
    const grant = { permission: { resource: 'branches', action: 'access_all' }, role: { organization_id: ctx.organizationId } };
    await prisma.rolePermission.deleteMany({ where: grant });
    await runDataSteps();
    await runDataSteps();
    const rows = await prisma.rolePermission.findMany({ where: grant, select: { role: { select: { slug: true } } } });
    const expected = SYSTEM_ROLE_SLUGS.filter((slug) => DEFAULT_ROLE_GRANTS[slug].some((g) => g.resource === 'branches' && g.action === 'access_all'));
    expect(rows.map((r) => r.role.slug).sort()).toEqual([...expected].sort());
    expect([...expected].sort()).toEqual(['accountant', 'admin', 'owner']);
  });
});
