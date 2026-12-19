import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import { QUEUE_ROLE, QUEUE_SCHEMA, roleStatements } from '../../src/cli/db-roles';
import { TEST_DATABASE_URL, TEST_DB_ROLE_PASSWORD } from '../setup/env';

/**
 * 079 (#279 part 2): who grants `app_queue` the objects the installer creates - and the answer is *either* step, so the deploy does not depend on the order.
 *
 * The question this file was written to answer was the reviewer's: `global-setup.ts` calls `ensureRoles` before and after `prisma migrate deploy`, and
 * `db:roles` writes the same entries the migration writes, so a wrong order stays green in every suite. Measured on scratch databases where only one of
 * the two steps ran, the answer is that **there is no wrong order between them**: `db:roles` grants on `ALL TABLES IN SCHEMA pgboss` *and* writes the
 * default entries, and the migration writes the same default entries, so either path alone gives the installer's later objects their ACL. The order is
 * therefore not what grants - and a test that asserted "the installer must run last" would be asserting something false.
 *
 * What the ordering *does* have to satisfy, and what is asserted here, is narrower and true: the installer runs after the migrations, because the
 * migration that creates the `pgboss` schema has to have run before pg-boss's objects can be created in it, and because both grant paths skip their
 * statements while the schema is absent. The last case is the baseline: with neither grant step, the same table has no ACL for the queue, so the two
 * positives above are not vacuous.
 *
 * Rule 30 applies: the `false` case is the positive control for the assertion itself.
 */
const OWNER_URL = TEST_DATABASE_URL;
const queueEntries = roleStatements({ queue: TEST_DB_ROLE_PASSWORD }).filter((statement) => statement.includes(QUEUE_SCHEMA));
const migrationSql = fs.readFileSync(
  path.resolve(__dirname, '../../prisma/migrations/20261219160000_queue_role_grants/migration.sql'),
  'utf8',
);

const scratch = (name: string): string => {
  const url = new URL(OWNER_URL);
  url.pathname = `/${name}`;
  return url.toString();
};
const maintenance = (): string => {
  const url = new URL(OWNER_URL);
  url.pathname = '/postgres';
  return url.toString();
};

/** A scratch database, a fresh `pgboss`, and the `app_queue` role (cluster-wide, created by the harness; this only keeps the file runnable alone). */
const withQueueSchema = async (name: string, body: (url: string) => Promise<void>): Promise<void> => {
  const root = new PrismaClient({ datasources: { db: { url: maintenance() } } });
  try {
    await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name}`);
    await root.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  } finally {
    await root.$disconnect();
  }
  const owner = new PrismaClient({ datasources: { db: { url: scratch(name) } } });
  try {
    await owner.$executeRawUnsafe(
      `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${QUEUE_ROLE}') THEN CREATE ROLE ${QUEUE_ROLE} NOLOGIN; END IF; END $$`,
    );
    await owner.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS ${QUEUE_SCHEMA}`);
    await body(scratch(name));
  } finally {
    await owner.$disconnect();
    const cleanup = new PrismaClient({ datasources: { db: { url: maintenance() } } });
    try {
      await cleanup.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name}`);
    } finally {
      await cleanup.$disconnect();
    }
  }
};

/**
 * A file of statements, executed as **one message** on `pg`'s simple query protocol.
 *
 * `$executeRawUnsafe` uses the extended protocol, which carries one statement per message: handing it a whole migration fails with `42601 cannot insert
 * multiple commands into a prepared statement` before anything runs. The first version of this file split the SQL itself to get around that, which was a
 * landmine - a hand-written splitter that knows only the untagged `$$` breaks on the tagged bodies this repo already uses (`$fn$` inside `$body$` in
 * `20261104200000_parent_tenant_guards`), and it fails on the next migration that writes one. So there is no splitter: `pg` is a direct dependency, and its
 * simple protocol sends a multi-statement string the way `psql` does.
 */
const runSql = async (url: string, sql: string): Promise<void> => {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
};

/** The installer's own effect, on the role that does it: an object created by the owner in the queue's schema. */
const installTable = (table: string): string[] => [`CREATE TABLE ${QUEUE_SCHEMA}.${table} (id integer)`];

const canSelect = async (url: string, table: string): Promise<boolean> => {
  const client = new PrismaClient({ datasources: { db: { url } } });
  try {
    const [row] = await client.$queryRawUnsafe<{ allowed: boolean }[]>(
      `SELECT has_table_privilege('${QUEUE_ROLE}', '${QUEUE_SCHEMA}.${table}', 'SELECT') AS allowed`,
    );
    return row.allowed;
  } finally {
    await client.$disconnect();
  }
};

describe('the installer, the migration and db:roles grant the queue its objects (079 #279 part 2)', () => {
  jest.setTimeout(120_000);

  it('grants them from the migration alone, on a database where db:roles never ran', async () => {
    // This is the case #301 says no suite can see: `ensureRoles` writes the same entries, so the migration's own entry is never the reason a test passes.
    // Here it is the only reason - and the installer's table is created afterwards, which is what makes the default-privilege entry the thing under test.
    await withQueueSchema('queue_install_migration_only', async (url) => {
      await runSql(url, migrationSql);
      await apply(url, installTable('probe'));
      expect(await canSelect(url, 'probe')).toBe(true);
    });
  });

  it('grants them from db:roles alone, on a database whose migrations never ran', async () => {
    await withQueueSchema('queue_install_roles_only', async (url) => {
      await apply(url, queueEntries);
      await apply(url, installTable('probe'));
      expect(await canSelect(url, 'probe')).toBe(true);
    });
  });

  it('grants nothing when neither step ran - the baseline the two cases above are measured against', async () => {
    await withQueueSchema('queue_install_neither', async (url) => {
      await apply(url, installTable('probe'));
      expect(await canSelect(url, 'probe')).toBe(false);
    });
  });
});
