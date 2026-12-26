import { PrismaClient } from '@prisma/client';
import { assertTestDatabaseIdentity, TEST_DATABASE_URL } from './env';
import { truncateTables } from './truncate';
import { closeAudit, drainAudit } from '../../src/modules/audit/audit.queue';
import { closeMessages } from '../../src/modules/message/message.queue';
import { closeCampaigns } from '../../src/modules/campaign/campaign.queue';
import redis, { redisConfigured } from '../../src/config/redis';
import appPrisma from '../../src/config/db';
import { bypassDb as bypassPrisma } from '../../src/config/db-bypass';
import { resetOutbox } from '../../src/shared/mailer';
import { settleAppointmentEvents } from '../../src/shared/appointment-events';
import { settle as settlePlatformAudit } from '../../src/modules/platform-audit/platform-audit.service';

/** Prisma client bound to the test database (never the development one). */
export const prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

/** Empties every application table (and the audit queue) so each suite starts from a known state. */
export const resetDb = async () => {
  await assertTestDatabaseIdentity(prisma);
  // 023: a booking's notification is written after the response — let it finish before the tables are emptied.
  await settleAppointmentEvents();
  // A platform request's audit row is written after the response (`recordQuietly`) — a TRUNCATE racing it deadlocked
  // (`tests/platform/auth.test.ts` under load, 2026-10-20).
  await settlePlatformAudit();
  // Sessions, lockout counters and reset tokens live in the isolated worktree Redis DB (loopback port 6381, DB 0) — start clean.
  // #387: unless this file is running the profile a clinic's machine runs (`CACHE_STORE=none`), where there is no Redis to
  // flush and the client refuses rather than pretending - the database reset below is the part every suite needs.
  if (redisConfigured()) await redis.flushdb();
  resetOutbox();
  await drainAudit();
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
  );
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  // A platform request's audit write starts on the response's `finish` event, which can come just after the test saw
  // the response — so after the settle above. If it races the TRUNCATE, Postgres picks one of them as a deadlock victim:
  // the quiet audit write is allowed to lose; the TRUNCATE settles again and retries.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await truncateTables(prisma, list);
      break;
    } catch (err) {
      if (attempt >= 3 || !String((err as Error).message).includes('40P01')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50));
      await settlePlatformAudit();
    }
  }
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
       ARRAY['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.prescriptions','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','dental.perio.research','clinical.exchange','org.multibranch','derm.chart','core.inventory','core.procurement','core.equipment'])
     ON CONFLICT DO NOTHING`
  );
  // 028 (P32): the dental modules also need the Dentistry specialty — the migration gives it to every existing
  // organisation; here every organisation a test inserts directly gets it from a trigger (it survives TRUNCATE).
  await prisma.$executeRawUnsafe(
    `INSERT INTO "specialties" ("id", "slug", "name", "name_ar", "status", "module_keys")
     VALUES ('00000000-0000-4000-8000-0000000000d1', 'dentistry', 'Dentistry', 'طب الأسنان', 'available', ARRAY['dental.chart','dental.perio'])
     ON CONFLICT DO NOTHING`
  );
  await prisma.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION test_give_dentistry() RETURNS trigger AS $$
     BEGIN
       INSERT INTO "organization_specialties" ("id", "organization_id", "specialty_id", "is_primary")
       SELECT gen_random_uuid(), NEW."id", "id", true FROM "specialties" WHERE "slug" = 'dentistry';
       RETURN NEW;
     END $$ LANGUAGE plpgsql`
  );
  await prisma.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION test_drop_specialties() RETURNS trigger AS $$
     BEGIN
       DELETE FROM "organization_specialties" WHERE "organization_id" = OLD."id";
       RETURN OLD;
     END $$ LANGUAGE plpgsql`
  );
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_drop_specialties ON "organizations"`);
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER test_drop_specialties BEFORE DELETE ON "organizations" FOR EACH ROW EXECUTE FUNCTION test_drop_specialties()`
  );
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_give_dentistry ON "organizations"`);
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER test_give_dentistry AFTER INSERT ON "organizations" FOR EACH ROW EXECUTE FUNCTION test_give_dentistry()`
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
  // Cross-organisation queries use a separate Prisma pool; close it with the tenant-scoped pool.
  await bypassPrisma.$disconnect();
  await prisma.$disconnect();
};
