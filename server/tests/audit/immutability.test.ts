import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { truncateTables } from '../setup/truncate';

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

  it('refuses UPDATE', async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE "audit_logs" SET action = 'read' WHERE id = $1::uuid`, id)).rejects.toThrow(/audit logs are immutable/);
    await expect(prisma.auditLog.update({ where: { id }, data: { description: 'y' } })).rejects.toThrow();
  });

  it('refuses DELETE', async () => {
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "audit_logs" WHERE id = $1::uuid`, id)).rejects.toThrow(/audit logs are immutable/);
    expect(await prisma.auditLog.count({ where: { id } })).toBe(1);
  });

  // Finish plan B4 (audit C1-15): TRUNCATE skips row triggers, so a statement trigger refuses it as well.
  it('refuses TRUNCATE, alone or among other tables', async () => {
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "audit_logs"`)).rejects.toThrow(/audit logs are immutable/);
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "rooms", "audit_logs" CASCADE`)).rejects.toThrow(/audit logs are immutable/);
    expect(await prisma.auditLog.count({ where: { id } })).toBe(1);
  });

  it('still allows the test reset, which switches the trigger off for its own transaction and back on', async () => {
    await truncateTables(prisma, '"audit_logs"');
    expect(await prisma.auditLog.count()).toBe(0);
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "audit_logs"`)).rejects.toThrow(/audit logs are immutable/);
  });
});

/**
 * #232: the operator trail was protected against UPDATE and DELETE and not against TRUNCATE, so the same statement that the clinic trail refuses
 * emptied the operator trail with nothing in the way. The two are held to one rule now, and this is the case that was missing.
 */
describe('platform_audit_logs immutability trigger', () => {
  beforeAll(async () => {
    await resetDb();
    await prisma.platformAuditLog.create({ data: { action: 'settings.update', outcome: 'success' } });
  });

  it('refuses UPDATE and DELETE', async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE "platform_audit_logs" SET action = 'other'`)).rejects.toThrow(/platform audit logs are immutable/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "platform_audit_logs"`)).rejects.toThrow(/platform audit logs are immutable/);
  });

  it('refuses TRUNCATE, alone or among other tables, which is what it did not do before', async () => {
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "platform_audit_logs"`)).rejects.toThrow(/platform audit logs are immutable/);
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "rooms", "platform_audit_logs" CASCADE`)).rejects.toThrow(/platform audit logs are immutable/);
    expect(await prisma.platformAuditLog.count()).toBeGreaterThan(0);
  });

  it('still allows the test reset, which switches both guards off for its own transaction and back on', async () => {
    await truncateTables(prisma, '"platform_audit_logs"');
    expect(await prisma.platformAuditLog.count()).toBe(0);
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "platform_audit_logs"`)).rejects.toThrow(/platform audit logs are immutable/);
  });
});

// One disconnect for the file, after both describes. `disconnectDb` quits the module-level Redis client as well as Prisma, and a second describe's
// `resetDb()` starts with `redis.flushdb()` - which rejects with "Connection is closed" if the first describe has already disconnected.
afterAll(disconnectDb);
