import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';

const PAIR = { resource: 'message_templates', action: 'write' } as const;
const KEY = `${PAIR.resource}:${PAIR.action}`;

/** The hand-written data step at the end of the `communication` migration (023 research R16). */
const dataStepStatements = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_communication'));
  if (!folder) throw new Error('communication migration not found');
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

/** slug -> scope of the new pair, for one organisation's roles. */
const grantsOf = async (organizationId: string) => {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { organization_id: organizationId }, permission: PAIR },
    include: { role: { select: { slug: true } } },
  });
  return Object.fromEntries(rows.map((r) => [r.role.slug, r.scope]));
};

/** data-model *Permissions*: Owner and Admin, scope all; nobody else. */
const EXPECTED = { owner: 'all', admin: 'all' };

/** 023 R16 (MVP v1.18 §20): existing organisations receive `message_templates:write` once; custom roles receive nothing. */
describe('migration communication: permission data step', () => {
  let one: SeededContext;
  let customRoleId: string;

  beforeAll(async () => {
    await resetDb();
    one = await seedOrgBranchAdmin();
    const two = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second Clinic' } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Admin', slug: 'admin', is_system: true } });
    await prisma.role.create({ data: { organization_id: two.id, name: 'Receptionist', slug: 'receptionist', is_system: true } });
    const custom = await prisma.role.create({ data: { organization_id: one.organizationId, name: 'Custom', slug: 'custom' } });
    customRoleId = custom.id;
    // "Before the pair existed": remove its grants from the seeded organisation.
    await prisma.rolePermission.deleteMany({ where: { permission: PAIR } });
  });
  afterAll(disconnectDb);

  it('says the same as config/permissions.ts (the catalogue new organisations are seeded from)', () => {
    const fromConfig: Record<string, string> = {};
    for (const slug of SYSTEM_ROLE_SLUGS) {
      const grant = DEFAULT_ROLE_GRANTS[slug].find((g) => `${g.resource}:${g.action}` === KEY);
      if (grant) fromConfig[slug] = grant.scope;
    }
    expect(fromConfig).toEqual(EXPECTED);
  });

  it('grants Owner and Admin of every organisation, nobody else', async () => {
    await runDataStep();
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
    const second = await prisma.organization.findFirstOrThrow({ where: { name: 'Second Clinic' } });
    expect(await grantsOf(second.id)).toEqual({ admin: 'all' });
  });

  it('changes nothing on a second run', async () => {
    const before = await prisma.rolePermission.count();
    const permissions = await prisma.permission.count();
    await runDataStep();
    expect(await prisma.rolePermission.count()).toBe(before);
    expect(await prisma.permission.count()).toBe(permissions);
    expect(await grantsOf(one.organizationId)).toEqual(EXPECTED);
  });

  it('gives a custom role and the other system roles nothing', async () => {
    const grants = await grantsOf(one.organizationId);
    expect(grants.custom).toBeUndefined();
    expect(await prisma.rolePermission.count({ where: { role_id: customRoleId } })).toBe(0);
    for (const slug of ['doctor', 'assistant', 'receptionist', 'accountant']) expect(grants[slug]).toBeUndefined();
  });
});
