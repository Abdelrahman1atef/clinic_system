import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

const PAIRS = [
  ['encounters', 'record_intake'],
  ['follow_ups', 'read'],
] as const;

const pairFilter = { OR: PAIRS.map(([resource, action]) => ({ resource, action })) };

/** The hand-written data step at the end of the `visit_intake` migration (020 research R1). */
const dataStepStatements = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_visit_intake'));
  if (!folder) throw new Error('visit_intake migration not found');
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

/** slug -> "resource:action" -> scope, for one organisation's roles and the two new pairs. */
const grantsOf = async (organizationId: string) => {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { organization_id: organizationId }, permission: pairFilter },
    include: { role: { select: { slug: true } }, permission: { select: { resource: true, action: true } } },
  });
  const out: Record<string, Record<string, string>> = {};
  for (const r of rows) {
    (out[r.role.slug] ??= {})[`${r.permission.resource}:${r.permission.action}`] = r.scope;
  }
  return out;
};

/** data-model *Permissions*: the Accountant gets neither pair, the Assistant no follow-up list. */
const EXPECTED = {
  owner: { 'encounters:record_intake': 'all', 'follow_ups:read': 'all' },
  admin: { 'encounters:record_intake': 'all', 'follow_ups:read': 'all' },
  doctor: { 'encounters:record_intake': 'own', 'follow_ups:read': 'own' },
  assistant: { 'encounters:record_intake': 'all' },
  receptionist: { 'encounters:record_intake': 'all', 'follow_ups:read': 'all' },
};

/** 020 R1 (FR-007, FR-015, FR-019): existing organisations receive the two pairs once; custom roles receive neither. */
describe('migration visit_intake: permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second Clinic' } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Doctor', slug: 'doctor', is_system: true } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Receptionist', slug: 'receptionist', is_system: true } });
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pairs existed": remove the two pairs' grants from the seeded organisation.
    await prisma.rolePermission.deleteMany({ where: { permission: pairFilter } });
  });
  afterAll(disconnectDb);

  it('says the same as config/permissions.ts (the catalogue new organisations are seeded from)', () => {
    const fromConfig: Record<string, Record<string, string>> = {};
    for (const slug of SYSTEM_ROLE_SLUGS) {
      for (const g of DEFAULT_ROLE_GRANTS[slug]) {
        if (PAIRS.some(([resource, action]) => g.resource === resource && g.action === action)) {
          (fromConfig[slug] ??= {})[`${g.resource}:${g.action}`] = g.scope;
        }
      }
    }
    expect(fromConfig).toEqual(EXPECTED);
  });

  it('grants the documented defaults, with their scopes, to the system roles of every organisation', async () => {
    await runDataStep();
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
    const second = await prisma.organization.findFirstOrThrow({ where: { name: 'Second Clinic' } });
    expect(await grantsOf(second.id)).toEqual({ doctor: EXPECTED.doctor, receptionist: EXPECTED.receptionist });
  });

  it('changes nothing on a second run', async () => {
    const before = await prisma.rolePermission.count();
    const permissions = await prisma.permission.count();
    await runDataStep();
    expect(await prisma.rolePermission.count()).toBe(before);
    expect(await prisma.permission.count()).toBe(permissions);
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
  });

  it('gives a custom role neither pair, and leaves an existing grant as an administrator set it', async () => {
    // An administrator narrowed the receptionist's grant after the upgrade: a re-run must not widen it back.
    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'follow_ups', action: 'read' } });
    await prisma.rolePermission.update({
      where: { role_id_permission_id: { role_id: one.roles.receptionist, permission_id: permission.id } },
      data: { scope: 'own' },
    });
    await runDataStep();
    const grants = await grantsOf(one.organizationId);
    expect(grants.custom).toBeUndefined();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
    expect(grants.receptionist['follow_ups:read']).toBe('own');
    expect(grants.accountant).toBeUndefined();
    expect(grants.owner).toEqual(EXPECTED.owner);
  });
});
