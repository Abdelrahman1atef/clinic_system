import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

const PAIRS = [
  ['clinical_data', 'export'],
  ['clinical_data', 'export_anonymised'],
  ['clinical_data', 'export_cohort'],
  ['clinical_data', 'import'],
] as const;

const pairFilter = { OR: PAIRS.map(([resource, action]) => ({ resource, action })) };

/** The `clinical_exchange` migration (021 data-model Migration 4). */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_clinical_exchange'));
  if (!folder) throw new Error('clinical_exchange migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** The hand-written data step at the end of the migration, split into statements without comment lines. */
const dataStepStatements = (): string[] => {
  const sql = migrationSql();
  return sql
    .slice(sql.indexOf('-- DATA STEP'))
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

/** slug -> "resource:action" -> scope, for one organisation's roles and the four new pairs. */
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

afterAll(disconnectDb);

/** MVP v1.16 §20: export/export_cohort/import for Owner and Admin; export_anonymised also for Doctor (own). */
const EXPECTED = {
  owner: {
    'clinical_data:export': 'all',
    'clinical_data:export_anonymised': 'all',
    'clinical_data:export_cohort': 'all',
    'clinical_data:import': 'all',
  },
  admin: {
    'clinical_data:export': 'all',
    'clinical_data:export_anonymised': 'all',
    'clinical_data:export_cohort': 'all',
    'clinical_data:import': 'all',
  },
  doctor: { 'clinical_data:export_anonymised': 'own' },
};

/** Existing organisations' system roles receive the new defaults once, on upgrade; custom roles nothing. */
describe('migration clinical_exchange: permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Second Clinic' } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Doctor', slug: 'doctor', is_system: true } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Receptionist', slug: 'receptionist', is_system: true } });
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pairs existed": remove the four pairs' grants from the seeded organisation.
    await prisma.rolePermission.deleteMany({ where: { permission: pairFilter } });
  });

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
    expect(await grantsOf(second.id)).toEqual({ doctor: EXPECTED.doctor });
  });

  it('changes nothing on a second run', async () => {
    const before = await prisma.rolePermission.count();
    const permissions = await prisma.permission.count();
    await runDataStep();
    expect(await prisma.rolePermission.count()).toBe(before);
    expect(await prisma.permission.count()).toBe(permissions);
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
  });

  it('gives a custom role nothing, and leaves an existing grant as an administrator set it, and no other role any of the four pairs', async () => {
    // An administrator narrowed the doctor's export_anonymised grant after the upgrade: a re-run must not widen it back.
    const anonymised = await prisma.permission.findFirstOrThrow({ where: { resource: 'clinical_data', action: 'export_anonymised' } });
    await prisma.rolePermission.update({
      where: { role_id_permission_id: { role_id: one.roles.doctor, permission_id: anonymised.id } },
      data: { scope: 'all' },
    });
    await runDataStep();
    const grants = await grantsOf(one.organizationId);
    expect(grants.custom).toBeUndefined();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
    expect(grants.doctor['clinical_data:export_anonymised']).toBe('all');
    for (const slug of ['assistant', 'receptionist', 'accountant'] as const) {
      expect(grants[slug]).toBeUndefined();
    }
  });
});
