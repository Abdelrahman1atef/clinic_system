import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEST_APP_DATABASE_URL, TEST_BYPASS_DATABASE_URL, TEST_DATABASE_URL } from '../setup/env';

/**
 * 079 (#269, #288): the `pgboss` schema is provisioned by a migration, and both runtime roles can use it.
 *
 * The failure this exists for: `shared/queue.pg.ts` awaits `start()`, which builds the schema's tables **as the role that connects** - `clinic_bypass` or
 * `clinic_app`, never the owner - and nothing created or granted the schema. On a fresh install with `QUEUE_DRIVER=postgres` the first process died at boot
 * with `permission denied for schema pgboss` and `/health/ready` answered 503; no gate saw it because the `queue-driver` job connected as `postgres`. The
 * `e2e` job found it the first time it ran the local profile against the real roles.
 *
 * **The statements the database cases apply are read out of the migration, never written here.** The harness re-runs `db:roles` on every run but never
 * re-applies a migration, so a case that only read the grants would stay green for ever after they were deleted from the file - and a case that granted
 * with its own copy of the statement would pass whether or not the migration still said it. So each case takes the file's statements, undoes them, watches
 * the role be refused, and applies them again: deleting a statement from the migration reds the case that needed it.
 *
 * And the role is checked, not assumed: every database case connects as `clinic_app` or `clinic_bypass` and asserts `current_user`. A case that asked the
 * owner whether the privilege exists would pass on a database where the roles cannot start the queue at all, which is exactly the state that shipped.
 */
const MIGRATION = path.resolve(__dirname, '../../prisma/migrations/20261219030000_queue_schema/migration.sql');
const migration = fs.readFileSync(MIGRATION, 'utf8');

/**
 * The two kinds of statement the migration makes about the schema, taken from the file. Matched by their own opening words so a `--` comment cannot supply
 * one, and each statement is a single line in that file by construction.
 */
const schemaGrant = migration.match(/^GRANT USAGE, CREATE ON SCHEMA pgboss [^;]+;$/gm) ?? [];
const defaultPrivileges = migration.match(/^ALTER DEFAULT PRIVILEGES [^;]+;$/gm) ?? [];

/** The undo of a `GRANT … TO x` statement the migration makes: the same statement read backwards, so the two cannot drift apart. */
const undo = (statement: string): string =>
  statement.replace(/\bGRANT\b/, 'REVOKE').replace(/\bTO\b/, 'FROM');

const ROLES = [
  { role: 'clinic_app', url: TEST_APP_DATABASE_URL },
  { role: 'clinic_bypass', url: TEST_BYPASS_DATABASE_URL },
];

const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
const clients = new Map(ROLES.map(({ role, url }) => [role, new PrismaClient({ datasources: { db: { url } } })]));

/** The maintenance connection, for the case that builds a database of its own. */
const maintenance = new URL(TEST_DATABASE_URL);
maintenance.pathname = '/postgres';
const admin = new PrismaClient({ datasources: { db: { url: maintenance.toString() } } });

afterAll(async () => {
  for (const client of clients.values()) await client.$disconnect();
  await owner.$disconnect();
  await admin.$disconnect();
});

describe('the queue schema a database queue installs into', () => {
  it('is created and granted by the migration, in the file that ships', () => {
    expect(migration).toMatch(/CREATE SCHEMA IF NOT EXISTS pgboss/);
    // `CREATE` on the schema is what pg-boss needs: it builds its tables, enum, functions and sequences there itself.
    expect(schemaGrant).toEqual(['GRANT USAGE, CREATE ON SCHEMA pgboss TO clinic_app, clinic_bypass;']);
    // And each role on what the other created, because which one starts first depends on how the process is configured. Every object kind pg-boss makes is
    // named, in both directions.
    for (const object of ['TABLES', 'SEQUENCES', 'FUNCTIONS', 'TYPES']) {
      expect(defaultPrivileges).toContain(`ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT ALL ON ${object} TO clinic_bypass;`);
      expect(defaultPrivileges).toContain(`ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT ALL ON ${object} TO clinic_app;`);
    }
  });

  it('is in the migrated database, which is where the first process finds it', async () => {
    const [row] = await owner.$queryRawUnsafe<{ schema: string | null }[]>("SELECT to_regnamespace('pgboss')::text AS schema");
    expect(row.schema).toBe('pgboss');
  });

  it.each(ROLES.map(({ role, url }) => [role, url] as const))(
    'lets %s build and use its own objects in pgboss, and refuses it when the migration\u2019s grant is undone',
    async (role, url) => {
      const client = new PrismaClient({ datasources: { db: { url } } });
      const table = `probe_${role}`;
      try {
        const [who] = await client.$queryRawUnsafe<{ current_user: string }[]>('SELECT current_user');
        expect(who.current_user).toBe(role);

        expect(schemaGrant).toHaveLength(1);
        await owner.$executeRawUnsafe(undo(schemaGrant[0]!));
        await expect(client.$executeRawUnsafe(`CREATE TABLE pgboss.${table} (id int)`)).rejects.toThrow(/permission denied for schema pgboss/);

        // Back, with the file's own statement: the refusal above is undone only because the migration still grants it.
        await owner.$executeRawUnsafe(schemaGrant[0]!);

        const [privileges] = await client.$queryRawUnsafe<{ usage: boolean; create: boolean }[]>(
          `SELECT has_schema_privilege(current_user, 'pgboss', 'USAGE') AS usage, has_schema_privilege(current_user, 'pgboss', 'CREATE') AS "create"`,
        );
        expect(privileges).toEqual({ usage: true, create: true });

        await client.$executeRawUnsafe(`CREATE TABLE pgboss.${table} (id int)`);
        await client.$executeRawUnsafe(`INSERT INTO pgboss.${table} VALUES (1)`);
        const [counted] = await client.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM pgboss.${table}`);
        expect(counted.n).toBe(1);
      } finally {
        if (schemaGrant.length > 0) await owner.$executeRawUnsafe(schemaGrant[0]!).catch(() => {});
        await owner.$executeRawUnsafe(`DROP TABLE IF EXISTS pgboss.${table}`).catch(() => {});
        await client.$disconnect();
      }
    },
  );

  it('applies as the CREATEROLE non-superuser owner the deployment doc promises', async () => {
    // `deployment.md` promises an operator that `DATABASE_MIGRATION_URL` is a `CREATEROLE`/`CREATEDB` non-superuser, and PostgreSQL 16 gives that owner
    // `ADMIN` on the roles it creates **without inheritance** - so `ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app` is refused with `permission denied to
    // change default privileges` on the first of the eight, and `migrate deploy` stops there. Nothing in CI ran the migrations as such an owner: the
    // `migrations` job and the `e2e` stack both use a superuser. This case is that configuration, on a database the owner owns.
    const OWNER = 'queue_schema_owner';
    const DATABASE = 'queue_schema_owner_test';
    const PASSWORD = 'queue_schema_owner_password';
    const scratchUrl = new URL(TEST_DATABASE_URL);
    scratchUrl.username = OWNER;
    scratchUrl.password = PASSWORD;
    scratchUrl.pathname = `/${DATABASE}`;
    const scratch = new PrismaClient({ datasources: { db: { url: scratchUrl.toString() } } });
    try {
      // **PostgreSQL 16 and later only, and skipped below with the reason.** The condition this case reproduces cannot exist before 16: `CREATEROLE`'s grant
      // inherits there, so the owner can already act as the roles and `ALTER DEFAULT PRIVILEGES` is permitted. The setup below also uses 16-only grammar
      // (`WITH ADMIN TRUE, INHERIT FALSE`; on 15 it is `WITH ADMIN OPTION`), so on 15 there is nothing to reproduce and a syntax error to report.
      //
      // **This case runs in CI from the commit that moved the harness to 16** (`deploy/compose.yaml`, 19 December 2026): before it every service container
      // was `postgres:15-alpine` and this body never executed - only the skip line above it did. A red here after that date is this case's own behaviour, not
      // a pre-existing failure, which is worth knowing before it is blamed on whatever lands next. Nothing in this repository runs on 15 any more: every
      // service container in CI is `postgres:16-alpine`, so `tests/rls/managed-owner.test.ts` - the migration itself, as a non-superuser owner - takes its
      // own `>= 160000` branch here too.
      const [version] = await admin.$queryRawUnsafe<{ version: number }[]>("SELECT current_setting('server_version_num')::int AS version");
      if (version.version < 160000) {
        console.warn(`queue-schema: skipped on PostgreSQL ${version.version} - CREATEROLE's grant inherits before 16, so this owner could already set the default privileges and the setup's syntax is 16-only`);
        return;
      }
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
      await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS ${OWNER}`);
      await admin.$executeRawUnsafe(`CREATE ROLE ${OWNER} LOGIN CREATEROLE CREATEDB NOSUPERUSER NOBYPASSRLS PASSWORD '${PASSWORD}'`);
      await admin.$executeRawUnsafe(`CREATE DATABASE ${DATABASE} OWNER ${OWNER}`);
      // What a managed service leaves behind: administer the roles, but with no inheritance and so no `SET ROLE`.
      await admin.$executeRawUnsafe(`GRANT clinic_app, clinic_bypass TO ${OWNER} WITH ADMIN TRUE, INHERIT FALSE`);

      // Every statement in the file, applied as that owner. The file is written one statement per line, and the assertion says so: a multi-line statement
      // would otherwise be skipped silently and this case would pass without applying it.
      const statements = migration.split('\n').filter((line) => line.trim() !== '' && !line.trim().startsWith('--'));
      expect(statements.every((statement) => statement.trim().endsWith(';'))).toBe(true);
      expect(statements.length).toBeGreaterThan(10);
      for (const statement of statements) await scratch.$executeRawUnsafe(statement);

      // And the result is the guarantee, measured on the database it built: the eight default privileges are set, and the roles can build in the schema.
      const [acl] = await scratch.$queryRawUnsafe<{ n: number }[]>(
        "SELECT count(*)::int AS n FROM pg_default_acl WHERE defaclnamespace = 'pgboss'::regnamespace",
      );
      expect(acl.n).toBe(8);
      const appUrl = new URL(TEST_APP_DATABASE_URL);
      appUrl.pathname = `/${DATABASE}`;
      const app = new PrismaClient({ datasources: { db: { url: appUrl.toString() } } });
      try {
        await app.$executeRawUnsafe('CREATE TABLE pgboss.owner_probe (id int)');
      } finally {
        await app.$disconnect();
      }
    } finally {
      await scratch.$disconnect();
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`).catch(() => {});
      await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS ${OWNER}`).catch(() => {});
    }
  });

  it('lets the second role use what the first one created - the default privileges, in both directions', async () => {
    const app = clients.get('clinic_app')!;
    const bypass = clients.get('clinic_bypass')!;
    const table = 'pgboss.cross_role_probe';
    try {
      // pg-boss's tables belong to whichever process started first, and the other role meets tables it does not own. Undone here first, so the case measures
      // the file rather than a database that was provisioned once: without the statements there is no undo, the first assertion fails, and the case reds.
      for (const statement of defaultPrivileges) await owner.$executeRawUnsafe(undo(statement));
      await app.$executeRawUnsafe(`CREATE TABLE ${table} (id int)`);
      await expect(bypass.$queryRawUnsafe(`SELECT count(*) FROM ${table}`)).rejects.toThrow(/permission denied for table/);
      await owner.$executeRawUnsafe(`DROP TABLE ${table}`);

      // And applied, exactly as the file has them.
      expect(defaultPrivileges.length).toBe(8);
      for (const statement of defaultPrivileges) await owner.$executeRawUnsafe(statement);

      await app.$executeRawUnsafe(`CREATE TABLE ${table} (id int)`);
      await app.$executeRawUnsafe(`INSERT INTO ${table} VALUES (1)`);
      await expect(bypass.$queryRawUnsafe(`SELECT count(*) FROM ${table}`)).resolves.toBeDefined();
      await bypass.$executeRawUnsafe(`INSERT INTO ${table} VALUES (2)`);
      const [both] = await bypass.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table}`);
      expect(both.n).toBe(2);

      // The reverse order, which is a worker-only process installing the schema before an API ever runs.
      await owner.$executeRawUnsafe(`DROP TABLE ${table}`);
      await bypass.$executeRawUnsafe(`CREATE TABLE ${table} (id int)`);
      await bypass.$executeRawUnsafe(`INSERT INTO ${table} VALUES (1)`);
      await expect(app.$queryRawUnsafe(`SELECT count(*) FROM ${table}`)).resolves.toBeDefined();
      await app.$executeRawUnsafe(`INSERT INTO ${table} VALUES (2)`);
      const [bothWays] = await app.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table}`);
      expect(bothWays.n).toBe(2);
    } finally {
      // The privileges the undo took away are put back whatever happened above, so the case is independent of the order it runs in.
      for (const statement of defaultPrivileges) await owner.$executeRawUnsafe(statement).catch(() => {});
      await owner.$executeRawUnsafe(`DROP TABLE IF EXISTS ${table}`).catch(() => {});
    }
  });
});
