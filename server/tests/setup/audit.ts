import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import { auditQueue, startAuditWorker } from '../../src/modules/audit/audit.queue';

/** Starts the in-process worker (as server.ts does) and waits for the queue connection. */
export const startAudit = async () => {
  startAuditWorker();
  await auditQueue().waitUntilReady();
};

/** Polls until an audit row matching `where` exists (entries are written asynchronously — spec §17). */
export const waitForAudit = async (where: Prisma.AuditLogWhereInput, timeoutMs = 4000) => {
  const started = Date.now();
  for (;;) {
    const row = await prisma.auditLog.findFirst({ where, orderBy: { created_at: 'desc' } });
    if (row) return row;
    if (Date.now() - started > timeoutMs) throw new Error(`No audit entry matching ${JSON.stringify(where)} within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

/**
 * The operator console's audit entry (platform realm): requests record it without awaiting it, so a test reading it right
 * after the answer can race the write under load (final-walk gate, 2026-10-24) — poll like `waitForAudit`.
 */
export const waitForPlatformAudit = async (where: Prisma.PlatformAuditLogWhereInput, timeoutMs = 10000) => {
  const started = Date.now();
  for (;;) {
    const row = await prisma.platformAuditLog.findFirst({ where, orderBy: { created_at: 'desc' } });
    if (row) return row;
    if (Date.now() - started > timeoutMs) throw new Error(`No platform audit entry matching ${JSON.stringify(where)} within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

/** Waits a moment and asserts that nothing matching `where` was written. */
export const expectNoAudit = async (where: Prisma.AuditLogWhereInput, settleMs = 400) => {
  await new Promise((r) => setTimeout(r, settleMs));
  return prisma.auditLog.count({ where });
};
