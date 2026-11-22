import fs from 'node:fs';
import path from 'node:path';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

const migration = path.join(__dirname, '../../prisma/migrations/20261121210000_staff_chat/migration.sql');

const replayGrants = async () => {
  const sql = fs.readFileSync(migration, 'utf8');
  const permissions = sql.indexOf('INSERT INTO "permissions"');
  const grantBlock = sql.indexOf('DO $$', permissions);
  if (permissions === -1 || grantBlock === -1) throw new Error('staff_chat migration grant statements are missing');
  await prisma.$executeRawUnsafe(sql.slice(permissions, grantBlock));
  await prisma.$executeRawUnsafe(sql.slice(grantBlock));
};

afterAll(disconnectDb);

it('grants existing Owners Manage once and leaves Read and Send to individual staff opt-in', async () => {
  await resetDb();
  const { organizationId, userId } = await seedOrgBranchAdmin();
  const permission = { resource: 'staff_chat' };
  await prisma.rolePermission.deleteMany({ where: { role: { organization_id: organizationId }, permission } });
  await prisma.permission.deleteMany({ where: permission });

  await replayGrants();
  await replayGrants();

  expect(await prisma.permission.findMany({ where: permission, orderBy: { action: 'asc' }, select: { action: true } }))
    .toEqual([{ action: 'manage' }, { action: 'read' }, { action: 'send' }]);
  expect(await prisma.rolePermission.findMany({
    where: { role: { organization_id: organizationId }, permission },
    select: { role: { select: { slug: true } }, permission: { select: { action: true } }, scope: true },
  })).toEqual([{ role: { slug: 'owner' }, permission: { action: 'manage' }, scope: 'all' }]);
  expect(await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { staff_chat_enabled: true } }))
    .toEqual({ staff_chat_enabled: false });
  expect(await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { staff_chat_enabled: true } }))
    .toEqual({ staff_chat_enabled: false });
});
