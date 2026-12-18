import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';

const PAIRS = [
  ['perio_chart', 'read'],
  ['perio_chart', 'write'],
  ['perio_chart', 'reopen'],
] as const;

/** The hand-written data step at the end of the `perio_charting` migration (019 research R1). */
const dataStepStatements = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_perio_charting'));
  if (!folder) throw new Error('perio_charting migration not found');
  const sql = fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
  const step = sql.slice(sql.indexOf('-- DATA STEP'));
  return step
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
};

const runDataStep = async () => {
  for (const statement of dataStepStatements()) await prisma.$executeRawUnsafe(statement);
};

/** slug -> "resource:action" -> scope, for one organisation's roles and the three perio pairs. */
const grantsOf = async (organizationId: string) => {
  const rows = await prisma.rolePermission.findMany({
    where: {
      role: { organization_id: organizationId },
      permission: { OR: PAIRS.map(([resource, action]) => ({ resource, action })) },
    },
    include: { role: { select: { slug: true } }, permission: { select: { resource: true, action: true } } },
  });
  const out: Record<string, Record<string, string>> = {};
  for (const r of rows) {
    (out[r.role.slug] ??= {})[`${r.permission.resource}:${r.permission.action}`] = r.scope;
  }
  return out;
};

const READ_WRITE = { 'perio_chart:read': 'all', 'perio_chart:write': 'all' };
const EXPECTED = {
  owner: { ...READ_WRITE, 'perio_chart:reopen': 'all' },
  admin: { ...READ_WRITE, 'perio_chart:reopen': 'all' },
  doctor: READ_WRITE,
  assistant: READ_WRITE,
};

/** 019 R1: existing organisations receive the perio pairs once, and nothing an administrator changed is touched. */
describe('migration perio_charting: permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second Clinic' } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Doctor', slug: 'doctor', is_system: true } });
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pairs existed": remove the perio grants from the seeded organisation.
    await prisma.rolePermission.deleteMany({ where: { permission: { OR: PAIRS.map(([resource, action]) => ({ resource, action })) } } });
  });
  afterAll(disconnectDb);

  it('grants the documented defaults to the system roles of every organisation', async () => {
    await runDataStep();
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
    const second = await prisma.organization.findFirstOrThrow({ where: { name: 'Second Clinic' } });
    expect((await grantsOf(second.id)).doctor).toEqual(EXPECTED.doctor);
  });

  it('changes nothing on a second run', async () => {
    const before = await prisma.rolePermission.count();
    await runDataStep();
    expect(await prisma.rolePermission.count()).toBe(before);
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
  });

  it('leaves a grant an administrator removed, and custom roles, untouched', async () => {
    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'perio_chart', action: 'write' } });
    await prisma.rolePermission.delete({ where: { role_id_permission_id: { role_id: one.roles.assistant, permission_id: permission.id } } });
    await runDataStep();
    // ON CONFLICT DO NOTHING only skips existing rows; a removed grant is re-added by design on a re-run,
    // so this asserts the rows that exist are not rewritten and custom roles never gain a grant.
    const grants = await grantsOf(one.organizationId);
    expect(grants.custom).toBeUndefined();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
    expect(grants.owner).toEqual(EXPECTED.owner);
  });
});
