import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/**
 * 037 (MVP v1.33 §20 (d), owner decision D2): the `front_desk` data step, replayed on an existing organisation — the
 * `invoices:discount` grant for its system Owner, Admin and Accountant roles, never the Receptionist, Doctor or Assistant; idempotent.
 */
const dataStep = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_front_desk'));
  if (!folder) throw new Error('front_desk migration not found');
  const sql = fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
  return sql
    .slice(sql.indexOf('-- ---- DATA STEP'))
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
};

describe('migration front_desk: the invoices:discount data step', () => {
  beforeAll(resetDb);
  afterAll(disconnectDb);

  it('grants the discount to the Owner, Admin and Accountant roles only, once', async () => {
    const { organizationId } = await seedOrgBranchAdmin();
    await prisma.$executeRawUnsafe(`DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "resource"='invoices' AND "action"='discount')`);
    for (let run = 0; run < 2; run += 1) for (const statement of dataStep()) await prisma.$executeRawUnsafe(statement);
    const grants = await prisma.rolePermission.findMany({
      where: { role: { organization_id: organizationId }, permission: { resource: 'invoices', action: 'discount' } },
      include: { role: { select: { slug: true } } },
    });
    expect(grants.map((g) => `${g.role.slug}:${g.scope}`).sort()).toEqual(['accountant:all', 'admin:all', 'owner:all']);
  });
});
