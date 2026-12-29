// 026 (R23 CI shards): imported first so its `dotenv.config()` runs before `@prisma/client`'s own auto-load of
// `server/.env` can set `DATABASE_URL` to the development database — see the comment in ./env.
import { assertTestDatabaseIdentity, TEST_DATABASE_URL, TEST_UPLOAD_DIR, TEST_DB_ROLE_PASSWORD } from './env';
import path from 'path';
import fs from 'fs';
import { PrismaClient } from '@prisma/client';
import { ensureRoles } from '../../src/cli/db-roles';
import { truncateTables } from './truncate';
import { migrateEnv, runMigrate } from './migrate';

/**
 * Jest globalSetup: make sure the test database exists and is migrated to the
 * current recorded history, then leave every table empty.
 */
export default async function globalSetup() {
  // 012-documents: start every run with an empty, throw-away upload root (never the development UPLOAD_DIR).
  fs.rmSync(TEST_UPLOAD_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEST_UPLOAD_DIR, { recursive: true });

  const url = new URL(TEST_DATABASE_URL);
  const dbName = url.pathname.replace(/^\//, '');

  // 1. Create the database if it is missing (connect to the maintenance DB).
  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
  try {
    const identity = await admin.$queryRaw<{ database_name: string }[]>`SELECT current_database() AS database_name`;
    if (identity[0]?.database_name !== 'postgres') {
      throw new Error('Test database maintenance connection has an unexpected database identity.');
    }
    const rows = await admin.$queryRawUnsafe<{ exists: boolean }[]>(
      `SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1) AS "exists"`,
      dbName
    );
    if (!rows[0]?.exists) {
      await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    }
  } catch (err) {
    throw new Error(
      `Cannot reach PostgreSQL at ${adminUrl.host} to prepare the test database. ` +
        `Is docker compose up? (${(err as Error).message})`
    );
  } finally {
    await admin.$disconnect();
  }

  // Verify the actual target session before role creation, migrations, or truncation.
  const identityClient = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
  try {
    await assertTestDatabaseIdentity(identityClient);
  } finally {
    await identityClient.$disconnect();
  }

  // 2. 028: the application roles first (default privileges cover the tables the migrations create), then the
  //    recorded migration history as the owner, then the grants again for tables that already existed.
  // 079: the store role gets the same test password as the others - it is a test-only role, and a second secret would only add a way to misconfigure the suite.
  // 079 (#279): and the queue role, on the same test-only password.
  const passwords = { app: TEST_DB_ROLE_PASSWORD, bypass: TEST_DB_ROLE_PASSWORD, store: TEST_DB_ROLE_PASSWORD, queue: TEST_DB_ROLE_PASSWORD };
  await ensureRoles(TEST_DATABASE_URL, passwords);
  // 079 (#1088): a guard, not the repair of an incident. `execSync` had no timeout at all, so a `prisma migrate deploy` that stopped making progress held a
  // CI job open with no red and no green. The deadline in ./migrate bounds the whole call and the failure says which of the five ends it met; nothing there
  // sets a PostgreSQL-level timeout, and the engine bounds its own advisory lock at ten seconds. See ./migrate.
  await runMigrate({
    cwd: path.resolve(__dirname, '../..'),
    env: migrateEnv(TEST_DATABASE_URL, process.env),
    databaseUrl: TEST_DATABASE_URL,
  });
  await ensureRoles(TEST_DATABASE_URL, passwords);

  // 3. Start from a clean slate.
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
  try {
    await assertTestDatabaseIdentity(prisma);
    const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
    );
    if (tables.length > 0) {
      const list = tables.map((t) => `"${t.tablename}"`).join(', ');
      await truncateTables(prisma, list);
    }
  } finally {
    await prisma.$disconnect();
  }
}
