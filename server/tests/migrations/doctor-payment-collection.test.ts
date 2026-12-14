import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { DEFAULT_ROLE_GRANTS } from '../../src/config/permissions';

const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((name) => name.endsWith('_doctor_payment_collection'));
  if (!folder) throw new Error('doctor_payment_collection migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

const migrationStatements = (): string[] => {
  const body = migrationSql().split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
  const statements: string[] = [];
  let current = '';
  let inBlock = false;
  for (const line of body.split('\n')) {
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBlock = !inBlock;
    if (!inBlock && line.trimEnd().endsWith(';')) {
      if (current.trim()) statements.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
};

const runMigration = async () => {
  for (const statement of migrationStatements()) await prisma.$executeRawUnsafe(statement);
};

const rollbackStatements = fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261203130000_doctor_payment_collection.sql'), 'utf8')
  .split(/^-- @@$/m).map((statement) => statement.trim()).filter((statement) => statement.replace(/^--.*$/gm, '').trim());

class Rollback extends Error {}

const grants = async (ctx: SeededContext) => {
  const rows = await prisma.rolePermission.findMany({
    where: { permission: { resource: 'payments', action: 'create' }, role: { organization_id: ctx.organizationId } },
    select: { scope: true, role: { select: { slug: true } } },
  });
  return Object.fromEntries(rows.map((row) => [row.role.slug, row.scope]));
};

afterAll(disconnectDb);

describe('Doctor Payments Create default', () => {
  let ctx: SeededContext;
  const beforeUpgrade = async () => {
    const paymentCreate = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'payments', action: 'create' } } });
    await prisma.rolePermission.deleteMany({ where: { role_id: ctx.roles.doctor, permission_id: paymentCreate.id } });
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });

  it('grants only the system Doctor role in existing organisations and matches the configured default', async () => {
    await beforeUpgrade();
    await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Senior doctor', slug: 'senior_doctor' } });
    await runMigration();

    const all = await grants(ctx);
    expect(all.doctor).toBe('all');
    expect(all.owner).toBe('all');
    expect(all.admin).toBe('all');
    expect(all.assistant).toBeUndefined();
    expect(all.senior_doctor).toBeUndefined();
    expect(DEFAULT_ROLE_GRANTS.doctor).toContainEqual({ resource: 'payments', action: 'create', scope: 'all' });
  });

  it('is idempotent', async () => {
    await beforeUpgrade();
    await runMigration();
    const first = await grants(ctx);
    await runMigration();
    expect(await grants(ctx)).toEqual(first);
  });

  it('does not persist the rollback statements when their transaction is rolled back', async () => {
    await beforeUpgrade();
    await runMigration();
    await expect(prisma.$transaction(async (tx) => {
      for (const statement of rollbackStatements) await tx.$executeRawUnsafe(statement);
      const rows = await tx.rolePermission.findMany({
        where: { permission: { resource: 'payments', action: 'create' }, role: { organization_id: ctx.organizationId, slug: 'doctor' } },
      });
      expect(rows).toHaveLength(0);
      throw new Rollback('undo');
    }, { timeout: 60_000 })).rejects.toBeInstanceOf(Rollback);
    expect((await grants(ctx)).doctor).toBe('all');
  });
});
