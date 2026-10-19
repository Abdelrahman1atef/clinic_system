import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/** 032: the `subscription_permissions` data step, replayed on an existing organisation — Owner only, idempotent. */
const statements = (): string[] => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_subscription_permissions'));
  if (!folder) throw new Error('subscription_permissions migration not found');
  return fs
    .readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
};

describe('migration subscription_permissions: data step', () => {
  beforeAll(resetDb);
  afterAll(disconnectDb);

  it('grants subscription read and manage to the Owner role only, once', async () => {
    const { organizationId } = await seedOrgBranchAdmin();
    await prisma.$executeRawUnsafe(`DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "resource"='subscription')`);
    for (let run = 0; run < 2; run += 1) for (const statement of statements()) await prisma.$executeRawUnsafe(statement);
    const grants = await prisma.rolePermission.findMany({
      where: { role: { organization_id: organizationId }, permission: { resource: 'subscription' } },
      include: { role: { select: { slug: true } }, permission: { select: { action: true } } },
    });
    expect(grants.map((g) => `${g.role.slug}:${g.permission.action}:${g.scope}`).sort()).toEqual(['owner:manage:all', 'owner:read:all']);
  });
});
