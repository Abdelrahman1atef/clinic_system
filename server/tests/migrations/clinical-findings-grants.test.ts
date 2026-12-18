import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';

const PAIRS = [
  ['clinical_catalog', 'read'],
  ['clinical_catalog', 'write'],
  ['encounters', 'record_findings'],
] as const;

/** The hand-written data step at the end of the `clinical_findings` migration (017 research R2). */
const dataStepStatements = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_clinical_findings'));
  if (!folder) throw new Error('clinical_findings migration not found');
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

/** slug → "resource:action" → scope, for one organisation's system roles and the three new pairs. */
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

const EXPECTED = {
  owner: { 'clinical_catalog:read': 'all', 'clinical_catalog:write': 'all', 'encounters:record_findings': 'all' },
  admin: { 'clinical_catalog:read': 'all', 'clinical_catalog:write': 'all', 'encounters:record_findings': 'all' },
  doctor: { 'clinical_catalog:read': 'all', 'encounters:record_findings': 'own' },
  assistant: { 'clinical_catalog:read': 'all', 'encounters:record_findings': 'all' },
};

/** 017 FR-006: existing organisations receive the new pairs once, and nothing an administrator changed is touched. */
describe('migration clinical_findings: permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second Clinic' } });
    // A second organisation whose system roles predate the pairs: same roles, no grants of the new pairs.
    const secondRole = await prisma.role.create({ data: { organization_id: two.id, name: 'Doctor', slug: 'doctor', is_system: true } });
    void secondRole;
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pairs existed": remove the three pairs' grants from the seeded organisation.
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

  it('leaves a grant an administrator changed, and custom roles, untouched', async () => {
    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'encounters', action: 'record_findings' } });
    // An administrator widened the doctor's scope after the first run; a re-run must not put it back to `own`.
    await prisma.rolePermission.update({
      where: { role_id_permission_id: { role_id: one.roles.doctor, permission_id: permission.id } },
      data: { scope: 'all' },
    });
    await runDataStep();
    const grants = await grantsOf(one.organizationId);
    expect(grants.doctor['encounters:record_findings']).toBe('all');
    expect(grants.custom).toBeUndefined();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
  });
});
