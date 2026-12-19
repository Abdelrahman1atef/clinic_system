import fs from 'fs';
import path from 'path';
import { Client } from 'pg';
import { QUEUE_ROLE, QUEUE_SCHEMA, roleStatements } from '../../src/cli/db-roles';
import { TEST_DATABASE_URL, TEST_DB_ROLE_PASSWORD } from '../setup/env';

/**
 * 079 (#279 part 2): who grants `app_queue` the objects the installer creates - and the answer is *either* step, so the deploy does not depend on the order.
 *
 * The question this file was written to answer was the reviewer's: `global-setup.ts` calls `ensureRoles` before and after `prisma migrate deploy`, and
 * `db:roles` writes the same entries the migration writes, so a wrong order stays green in every suite. Measured on scratch databases where only one of the
 * two steps ran, the answer is that **there is no wrong order between them**: `db:roles` grants on `ALL TABLES IN SCHEMA pgboss` *and* writes the default
 * entries, and the migration writes the same default entries, so either path alone gives the installer's later objects their ACL. The order is therefore not
 * what grants - and a test that asserted "the installer must run last" would be asserting something false.
 *
 * What the ordering *does* have to satisfy, and what is asserted here, is narrower and true: the installer runs after the migrations, because the migration
 * that creates the `pgboss` schema has to have run before pg-boss's objects can be created in it, and because both grant paths skip their statements while the
 * schema is absent. The last case is the baseline: with neither grant step, the same table has no ACL for the queue, so the two positives are not vacuous.
 *
 * Rule 30 applies: the `false` case is the positive control for the assertion itself.
 *
 * **Everything here goes through `pg`, including the migration file itself.** `$executeRawUnsafe` uses the extended protocol, which carries one statement per
 * message, so a whole migration cannot go through it - and the first version of this file split the SQL by hand to get around that, which broke on the tagged
 * dollar bodies this repo already writes (`$fn$` inside `$body$`). `pg`'s simple protocol sends a multi-statement string the way `psql` does, so the file is
 * handed over whole and there is no splitter to be wrong.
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

/** One message, one connection: `psql`'s behaviour, which is what a file of statements needs. */
const runSql = async (url: string, sql: string): Promise<void> => {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
};

/** A scratch database with a fresh `pgboss`, and the `app_queue` role (cluster-wide, created by the harness; this keeps the file runnable alone). */
const withQueueSchema = async (name: string, body: (url: string) => Promise<void>): Promise<void> => {
  await runSql(maintenance(), `DROP DATABASE IF EXISTS ${name}`);
  await runSql(maintenance(), `CREATE DATABASE ${name}`);
  try {
    await runSql(
      scratch(name),
      `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${QUEUE_ROLE}') THEN CREATE ROLE ${QUEUE_ROLE} NOLOGIN; END IF; END $$`,
    );
    await runSql(scratch(name), `CREATE SCHEMA IF NOT EXISTS ${QUEUE_SCHEMA}`);
    await body(scratch(name));
  } finally {
    await runSql(maintenance(), `DROP DATABASE IF EXISTS ${name}`);
  }
};

/** The installer's own effect, by the role that does it: an object created by the owner in the queue's schema. */
const installTable = (table: string): string => `CREATE TABLE ${QUEUE_SCHEMA}.${table} (id integer)`;

const canSelect = async (url: string, table: string): Promise<boolean> => {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ allowed: boolean }>(
      `SELECT has_table_privilege('${QUEUE_ROLE}', '${QUEUE_SCHEMA}.${table}', 'SELECT') AS allowed`,
    );
    return rows[0].allowed;
  } finally {
    await client.end();
  }
};

describe('the installer, the migration and db:roles grant the queue its objects (079 #279 part 2)', () => {
  jest.setTimeout(120_000);

  it('grants them from the migration alone, on a database where db:roles never ran', async () => {
    // This is the case #301 says no suite can see: `ensureRoles` writes the same entries, so the migration's own entry is never the reason a test passes.
    // Here it is the only reason - and the installer's table is created afterwards, which is what makes the default-privilege entry the thing under test.
    await withQueueSchema('queue_install_migration_only', async (url) => {
      await runSql(url, migrationSql);
      await runSql(url, installTable('probe'));
      expect(await canSelect(url, 'probe')).toBe(true);
    });
  });

  it('grants them from db:roles alone, on a database whose migrations never ran', async () => {
    await withQueueSchema('queue_install_roles_only', async (url) => {
      // `roleStatements` returns statements **without** their terminators (every one in `db-roles.ts` ends at `END $$`), which the per-statement
      // `$executeRawUnsafe` did not need and the simple protocol does: joined with a bare newline the server reads `END $$` then `DO` and reports
      // `syntax error at or near "DO"`. The terminators are the test's job, because the producer never carried them.
      await runSql(url, `${queueEntries.join(';\n')};`);
      await runSql(url, installTable('probe'));
      expect(await canSelect(url, 'probe')).toBe(true);
    });
  });

  it('grants nothing when neither step ran - the baseline the two cases above are measured against', async () => {
    await withQueueSchema('queue_install_neither', async (url) => {
      await runSql(url, installTable('probe'));
      expect(await canSelect(url, 'probe')).toBe(false);
    });
  });
});
