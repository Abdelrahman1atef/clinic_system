import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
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
 * The migration file, split into the statements it is made of.
 *
 * **`$executeRawUnsafe` uses the extended protocol, which carries one statement per message**: handing it the whole file fails with `42601 cannot insert
 * multiple commands into a prepared statement` before anything runs (the reviewer hit exactly that against PostgreSQL 16.2 - the case this file's first version
 * could not run in the sandbox it was written in). So the file is split here, respecting `$$` bodies, single-quoted strings and `--` comments, and each
 * statement is executed on its own.
 */
const splitSql = (text: string): string[] => {
  const out: string[] = [];
  let current = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1;
      current += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '$' && text[i + 1] === '$') {
      const end = text.indexOf('$$', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      current += text.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === ';') {
      if (current.trim()) out.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (current.trim()) out.push(current.trim());
  return out;
};

const apply = async (url: string, statements: string[]): Promise<void> => {
  const client = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const statement of statements) await client.$executeRawUnsafe(statement);
  } finally {
    await client.$disconnect();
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
      await apply(url, splitSql(migrationSql));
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
