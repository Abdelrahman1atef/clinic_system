import type { PrismaClient } from '@prisma/client';

/**
 * Finish plan B4: `audit_logs` refuses TRUNCATE (migration 20261102100000) - so the test reset, the one place that really means to
 * empty it, switches that trigger off inside its own transaction and back on before it commits. Anything else that truncates it is
 * refused (tests/audit/immutability.test.ts). A database that has not been migrated that far has no such trigger; the guards allow for it.
 */
const TRIGGER_STATE = (action: 'DISABLE' | 'ENABLE') => `
  DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_logs_no_truncate') THEN
      ALTER TABLE "audit_logs" ${action} TRIGGER "audit_logs_no_truncate";
    END IF;
  END $$`;

export const truncateTables = async (client: PrismaClient, list: string): Promise<void> => {
  await client.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(TRIGGER_STATE('DISABLE'));
    await tx.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
    await tx.$executeRawUnsafe(TRIGGER_STATE('ENABLE'));
  });
};
