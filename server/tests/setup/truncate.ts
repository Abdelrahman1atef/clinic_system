import type { PrismaClient } from '@prisma/client';
import { assertTestDatabaseIdentity } from './env';

/**
 * Finish plan B4: `audit_logs` refuses TRUNCATE (migration 20261102200000) - so the test reset, the one place that really means to
 * empty it, switches that trigger off inside its own transaction and back on before it commits. Anything else that truncates it is
 * refused (tests/audit/immutability.test.ts). A database that has not been migrated that far has no such trigger; the guards allow for it.
 *
 * #232: `platform_audit_logs` gets the same statement-level guard (migration 20261218020000), so the reset switches both off and both back on.
 */
const TRIGGER_STATE = (action: 'DISABLE' | 'ENABLE') => `
  DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_logs_no_truncate') THEN
      ALTER TABLE "audit_logs" ${action} TRIGGER "audit_logs_no_truncate";
    END IF;
    IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'platform_audit_logs_no_truncate') THEN
      ALTER TABLE "platform_audit_logs" ${action} TRIGGER "platform_audit_logs_no_truncate";
    END IF;
  END $$`;

/**
 * The reset takes locks on every table, so on a busy machine (another suite on the same cluster, a long run, low memory) it can wait longer than Prisma's
 * 5 s default for an interactive transaction - "Transaction already closed ... 9352 ms passed" failed `platform/audit` and `audit/immutability` without a
 * product fault. An explicit, longer timeout (no retries: a real deadlock must still fail the file).
 */
export const TRUNCATE_TIMEOUT_MS = 60_000;

export const truncateTables = async (client: PrismaClient, list: string): Promise<void> => {
  await assertTestDatabaseIdentity(client);
  await client.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(TRIGGER_STATE('DISABLE'));
      await tx.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
      await tx.$executeRawUnsafe(TRIGGER_STATE('ENABLE'));
    },
    { timeout: TRUNCATE_TIMEOUT_MS, maxWait: TRUNCATE_TIMEOUT_MS }
  );
};
