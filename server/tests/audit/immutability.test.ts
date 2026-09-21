import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/** Spec §17 business rule 1 (US3, SC-003): audit rows can neither be updated nor deleted, even directly. */
describe('audit_logs immutability trigger', () => {
  let id: string;

  beforeAll(async () => {
    await resetDb();
    const ctx = await seedOrgBranchAdmin();
    const row = await prisma.auditLog.create({
      data: { organization_id: ctx.organizationId, user_id: ctx.userId, action: 'create', entity_type: 'patient', entity_id: ctx.userId, description: 'x' },
    });
    id = row.id;
  });
  afterAll(disconnectDb);

  it('refuses UPDATE', async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE "audit_logs" SET action = 'read' WHERE id = $1::uuid`, id)).rejects.toThrow(/audit logs are immutable/);
    await expect(prisma.auditLog.update({ where: { id }, data: { description: 'y' } })).rejects.toThrow();
  });

  it('refuses DELETE', async () => {
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "audit_logs" WHERE id = $1::uuid`, id)).rejects.toThrow(/audit logs are immutable/);
    expect(await prisma.auditLog.count({ where: { id } })).toBe(1);
  });

  it('still allows the test reset (TRUNCATE bypasses row triggers by design)', async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "audit_logs"`);
    expect(await prisma.auditLog.count()).toBe(0);
  });
});
