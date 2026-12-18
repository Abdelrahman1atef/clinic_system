import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

const PAIR = { resource: 'patients', action: 'import' } as const;

/** The hand-written data step at the end of the `pilot_readiness` migration (026, following 020's pattern). */
const dataStepStatements = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_pilot_readiness'));
  if (!folder) throw new Error('pilot_readiness migration not found');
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

/** slug -> scope, for one organisation's roles and the `patients:import` pair. */
const grantsOf = async (organizationId: string) => {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { organization_id: organizationId }, permission: PAIR },
    include: { role: { select: { slug: true } } },
  });
  const out: Record<string, string> = {};
  for (const r of rows) out[r.role.slug] = r.scope;
  return out;
};

/** data-model *Permissions*: Owner and Admin only (D21, FR-043). */
const EXPECTED = { owner: 'all', admin: 'all' };

/** 026 (D21, FR-043): existing organisations receive the pair once; every other system role and custom roles get none. */
describe('migration pilot_readiness: patients:import permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Second Clinic' } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Owner', slug: 'owner', is_system: true } });
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pair existed": remove its grants from the seeded organisation.
    await prisma.rolePermission.deleteMany({ where: { permission: PAIR } });
  });
  afterAll(disconnectDb);

  it('says the same as config/permissions.ts (the catalogue new organisations are seeded from)', () => {
    const fromConfig: Record<string, string> = {};
    for (const slug of SYSTEM_ROLE_SLUGS) {
      const grant = DEFAULT_ROLE_GRANTS[slug].find((g) => g.resource === PAIR.resource && g.action === PAIR.action);
      if (grant) fromConfig[slug] = grant.scope;
    }
    expect(fromConfig).toEqual(EXPECTED);
  });

  it('grants the documented default, with its scope, to Owner and Admin of every organisation', async () => {
    await runDataStep();
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
    const second = await prisma.organization.findFirstOrThrow({ where: { name: 'Second Clinic' } });
    expect(await grantsOf(second.id)).toEqual({ owner: 'all' });
  });

  it('changes nothing on a second run', async () => {
    const before = await prisma.rolePermission.count();
    const permissions = await prisma.permission.count();
    await runDataStep();
    expect(await prisma.rolePermission.count()).toBe(before);
    expect(await prisma.permission.count()).toBe(permissions);
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
  });

  it('gives a custom role nothing, and leaves an existing grant as an administrator set it', async () => {
    // An administrator narrowed the admin's grant after the upgrade: a re-run must not widen it back.
    const permission = await prisma.permission.findFirstOrThrow({ where: PAIR });
    await prisma.rolePermission.update({
      where: { role_id_permission_id: { role_id: one.roles.admin, permission_id: permission.id } },
      data: { scope: 'own' },
    });
    await runDataStep();
    const grants = await grantsOf(one.organizationId);
    expect(customRoleId).toBeTruthy();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
    expect(grants.admin).toBe('own');
    expect(grants.owner).toBe('all');
    expect(grants.doctor).toBeUndefined();
    expect(grants.assistant).toBeUndefined();
    expect(grants.receptionist).toBeUndefined();
    expect(grants.accountant).toBeUndefined();
  });
});
