import { PrismaClient } from '@prisma/client';
import { TEST_DATABASE_URL } from './env';
import { closeAudit, drainAudit } from '../../src/modules/audit/audit.queue';
import { closeMessages } from '../../src/modules/message/message.queue';
import { closeCampaigns } from '../../src/modules/campaign/campaign.queue';
import redis from '../../src/config/redis';
import appPrisma from '../../src/config/db';
import { resetOutbox } from '../../src/shared/mailer';
import { settleAppointmentEvents } from '../../src/shared/appointment-events';

/** Prisma client bound to the test database (never the development one). */
export const prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

/** Empties every application table (and the audit queue) so each suite starts from a known state. */
export const resetDb = async () => {
  // 023: a booking's notification is written after the response — let it finish before the tables are emptied.
  await settleAppointmentEvents();
  // Sessions, lockout counters and reset tokens live in the test Redis DB (REDIS_DB=1) — start clean.
  await redis.flushdb();
  resetOutbox();
  await drainAudit();
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
  );
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  await seedReferenceRows();
};

/**
 * 028: organisations point at a plan (default = Enterprise, fixed id) — the truncation above removes the rows the
 * migration seeded, so the one every directly created organisation needs is put back.
 */
export const seedReferenceRows = async () => {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "plans" ("id", "code", "name", "name_ar", "limits", "module_keys")
     VALUES ('00000000-0000-4000-8000-0000000000e1', 'enterprise', 'Enterprise', 'المؤسسات',
       '{"users":null,"providers":null,"branches":null,"messages_per_month":null,"storage_bytes":null}',
       ARRAY['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','dental.perio.research','clinical.exchange','org.multibranch'])
     ON CONFLICT DO NOTHING`
  );
};

export const disconnectDb = async () => {
  // 023: the notifications of the last bookings (written after their responses) finish on the open connections.
  await settleAppointmentEvents();
  await closeAudit();
  // 023: a send enqueues its message (nothing consumes the queue under Jest); close the queue's connections.
  await closeMessages();
  // 024: the campaign scheduler's queue, if a test opened it (never started under Jest otherwise).
  await closeCampaigns();
  await redis.quit().catch(() => undefined);
  // Jest gives every test file a fresh module registry, so each suite has its own app client and
  // pool; leaving it open exhausts Postgres max_connections over a full run and keeps Jest alive.
  await appPrisma.$disconnect();
  await prisma.$disconnect();
};
