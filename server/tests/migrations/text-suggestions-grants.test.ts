import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

/** 040 (MVP v1.36 §20): the `text_suggestions` migration's data step, replayed — existing system roles get the grants once. */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_text_suggestions'));
  if (!folder) throw new Error('text_suggestions migration not found');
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

const PAIRS = { OR: ['read', 'write'].map((action) => ({ resource: 'text_suggestions', action })) };

const grantsOf = async (organizationId: string) => {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { organization_id: organizationId }, permission: PAIRS },
    include: { role: { select: { slug: true } }, permission: { select: { action: true } } },
  });
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.role.slug] ??= []).push(r.permission.action);
  for (const slug of Object.keys(out)) out[slug].sort();
  return out;
};

const expected = () =>
  Object.fromEntries(
    SYSTEM_ROLE_SLUGS.map((slug) => [slug, DEFAULT_ROLE_GRANTS[slug].filter((g) => g.resource === 'text_suggestions').map((g) => g.action).sort()] as const).filter(([, actions]) => actions.length > 0),
  );

afterAll(disconnectDb);

describe('text_suggestions data step', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('grants Text Suggestions Read to every system role and Write to Owner and Admin, once', async () => {
    await prisma.rolePermission.deleteMany({ where: { role: { organization_id: ctx.organizationId }, permission: PAIRS } });
    await prisma.permission.deleteMany({ where: PAIRS });
    expect(await grantsOf(ctx.organizationId)).toEqual({});
    await runDataSteps();
    await runDataSteps();
    expect(await grantsOf(ctx.organizationId)).toEqual(expected());
    expect(expected()).toEqual({
      owner: ['read', 'write'], admin: ['read', 'write'], doctor: ['read'], assistant: ['read'], receptionist: ['read'], accountant: ['read'],
    });
    expect(await prisma.permission.count({ where: PAIRS })).toBe(2);
  });

  it('leaves custom roles without the grants', async () => {
    const custom = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Lab', slug: 'lab' } });
    await runDataSteps();
    expect(await prisma.rolePermission.count({ where: { role_id: custom.id } })).toBe(0);
  });
});
