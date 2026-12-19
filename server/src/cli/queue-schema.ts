/**
 * 079 (#279): the installer's queue step - the one process that creates the `pgboss` schema's objects, as the owner.
 *
 * The runtime connects as `app_queue`, which holds `SELECT/INSERT/UPDATE/DELETE` on `pgboss.*`, `USAGE` on that schema and no `CREATE` in it - so pg-boss
 * cannot install itself at boot, and `shared/queue.pg.ts` constructs it with `migrate: false`. This command is what installs it instead:
 *
 *   DATABASE_MIGRATION_URL=<owner> node dist/cli/queue-schema.js
 *
 * It runs **as the migration owner**, and that is the whole design, not a detail: `ALTER DEFAULT PRIVILEGES` is scoped to the role that runs it, so the
 * default privileges that give `app_queue` its DML on objects created later belong to this role. A different role here means tables with no grant and a boot
 * failure that reads exactly like #288's (`permission denied for schema pgboss`). The owner of `pgboss.queue` is read back at the end and reported, so a
 * misconfigured run says so instead of leaving it for the first job.
 *
 * Idempotent: pg-boss's installation is `CREATE ... IF NOT EXISTS` throughout and `start()` migrates an older schema in place, so an upgrade runs this the same
 * way a fresh install does. `supervise` and `schedule` are off - this process installs and leaves; the runtime process is the one that works.
 */
import { env } from '../config/env';

export const QUEUE_SCHEMA = 'pgboss';

/** The connection this must run as: the migration owner. `DATABASE_URL` is the application role and is refused by name rather than used by accident. */
export const ownerUrl = (): string => {
  const url = env.DATABASE_MIGRATION_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATION_URL is not set: the queue schema is created as the database owner (the installer runs this step as that role)');
  }
  return url;
};

export const installQueueSchema = async (connectionString: string = ownerUrl()): Promise<{ tables: number; owner: string }> => {
  const { PgBoss } = await import('pg-boss');
  const boss = new PgBoss({
    connectionString,
    schema: QUEUE_SCHEMA,
    // This is the process that is allowed to create and migrate the schema's objects; the runtime is not.
    createSchema: true,
    migrate: true,
    supervise: false,
    schedule: false,
  });
  await boss.start();
  await boss.stop({ graceful: false });

  // Read back what was made and who owns it. The owner is what the default privileges are scoped to, so a run that created the objects as somebody else has
  // granted `app_queue` nothing - the failure this command exists to prevent, said out loud here rather than at the first job.
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ datasourceUrl: connectionString });
  try {
    const [row] = await client.$queryRawUnsafe<{ tables: bigint | number; owner: string }[]>(
      `SELECT count(*) AS tables, coalesce(min(tableowner), '(none)') AS owner
         FROM pg_tables WHERE schemaname = '${QUEUE_SCHEMA}'`,
    );
    return { tables: Number(row.tables), owner: row.owner };
  } finally {
    await client.$disconnect();
  }
};

export const main = async (): Promise<void> => {
  const result = await installQueueSchema();
  console.log(`The ${QUEUE_SCHEMA} schema is in place: ${result.tables} table(s), owned by ${result.owner}.`);
};

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
