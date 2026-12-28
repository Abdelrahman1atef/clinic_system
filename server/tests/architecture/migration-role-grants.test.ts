import { execFileSync } from 'child_process';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { TEST_DATABASE_URL } from '../setup/env';

/**
 * 079 (#301): the grants a *migration* makes are the grants a fresh clinic install gets, and nothing proved them. `tests/setup/global-setup.ts`
 * runs `ensureRoles` (i.e. `db:roles`) before and after `prisma migrate deploy`, and `db-roles.ts` writes the same `ALTER DEFAULT PRIVILEGES`
 * statements the migrations write - so in the suite both are present, and a regression in the migration alone stays green. Only a regression
 * in both files reds anything.
 *
 * This test applies the migrations to a database where `db:roles` has never run for that database, and reads the catalogue. The roles
 * themselves exist on the cluster (the suite needs them, and a migration grants to a role that is absent only because the migration creates
 * it), but the default privileges are per database, so whatever `pg_default_acl` holds in the scratch database came from the migration files
 * and from nothing else.
 *
 * It is the same shape as the finding's suggestion, and it would have caught the `FOR ROLE` hole the review of #299 found before CI did.
 */
jest.setTimeout(300_000);

const serverRoot = path.resolve(__dirname, '../..');
const owner = new URL(TEST_DATABASE_URL).username;

const maintenanceUrl = () => {
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = '/postgres';
  return url.toString();
};

const scratchUrl = (name: string) => {
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${name}`;
  return url.toString();
};

describe('the grants a migration makes, with db:roles never run (#301)', () => {
  const database = `clinic_grants_${process.pid}_${Date.now().toString(36)}`;
  let maintenance: PrismaClient;
  let scratch: PrismaClient;

  beforeAll(async () => {
    maintenance = new PrismaClient({ datasources: { db: { url: maintenanceUrl() } } });
    await maintenance.$executeRawUnsafe(`CREATE DATABASE "${database}"`);
    // No `ensureRoles` for this database: that is the whole point. The migrations run as the owner, exactly as the installer runs them.
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: serverRoot,
      stdio: 'pipe',
      timeout: 240_000,
      env: { ...process.env, DATABASE_URL: scratchUrl(database), DATABASE_MIGRATION_URL: scratchUrl(database) },
    });
    scratch = new PrismaClient({ datasources: { db: { url: scratchUrl(database) } } });
  });

  afterAll(async () => {
    await scratch?.$disconnect().catch(() => undefined);
    await maintenance?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => undefined);
    await maintenance?.$disconnect().catch(() => undefined);
  });

  it('registers the queue default privileges for both connecting roles and for the owner, in pgboss only', async () => {
    const rows = await scratch.$queryRawUnsafe<{ role: string; objects: string[] }[]>(`
      SELECT a.defaclrole::regrole::text AS role, array_agg(DISTINCT a.defaclobjtype::text) AS objects
        FROM pg_default_acl a
        JOIN pg_namespace n ON n.oid = a.defaclnamespace
       WHERE n.nspname = 'pgboss' AND a.defaclacl::text LIKE '%app_queue=%'
       GROUP BY a.defaclrole`);
    expect(rows.map((row) => row.role).sort()).toEqual(['clinic_app', 'clinic_bypass', owner].sort());
    // Tables, sequences and functions, as a set: `string_agg` would have made this depend on the database's collation, which the scratch
    // database inherits from template1 - green on CI's en_US.utf8 cluster and red on a --locale=C one.
    for (const row of rows) expect([...row.objects].sort()).toEqual(['S', 'f', 'r']);
  });

  it('gives app_queue nothing in public, which is what makes the queue connection narrow', async () => {
    // The objects are named as text (`pg_tables`, `pg_sequences`) rather than handed to the privilege functions as OIDs from one `pg_class`
    // scan. That is not style: the first run of this case read `pg_class` and filtered on `relkind = 'S'`, and PostgreSQL evaluated
    // `has_sequence_privilege` on a TOAST table's OID before the filter - `"pg_toast_..." is not a sequence`, 42809. Naming the object also
    // says which relation is meant, which an OID from a mixed scan does not.
    const rows = await scratch.$queryRawUnsafe<{ tables: string; sequences: string; schema_create: boolean }[]>(`
      SELECT (SELECT count(*) FROM pg_tables t
               WHERE t.schemaname = 'public' AND has_table_privilege('app_queue', format('%I.%I', t.schemaname, t.tablename), 'SELECT'))::text AS tables,
             (SELECT count(*) FROM pg_sequences s
               WHERE s.schemaname = 'public' AND has_sequence_privilege('app_queue', format('%I.%I', s.schemaname, s.sequencename), 'USAGE'))::text AS sequences,
             has_schema_privilege('app_queue', 'public', 'CREATE') AS schema_create`);
    expect(rows[0]).toEqual({ tables: '0', sequences: '0', schema_create: false });
  });

  it('applies those defaults to a table created after the migration ran, as each role that builds them', async () => {
    // Default privileges apply for the role that *creates* the object, so the probe has to be created as the role that creates pg-boss's tables:
    // `shared/queue.pg.ts` connects with `DATABASE_BYPASS_URL ?? DATABASE_URL`, i.e. clinic_bypass or clinic_app, and the queue_schema migration
    // grants both `CREATE` on pgboss and the owner membership in both, so this connection can become either one for a transaction. A probe created
    // as the owner would exercise the owner's own entry and prove nothing about the two `FOR ROLE` blocks this migration exists for.
    for (const role of ['clinic_app', 'clinic_bypass']) {
      const table = `pgboss.grant_probe_${role}`;
      await scratch.$transaction(async (tx) => {
        // `SET LOCAL` inside the transaction: a bare `SET ROLE` on a pooled client would not stick, and would leak into the next statement.
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        await tx.$executeRawUnsafe(`CREATE TABLE ${table} (id integer primary key)`);
        const [rights] = await tx.$queryRawUnsafe<{ can_read: boolean; can_write: boolean; can_delete: boolean }[]>(`
          SELECT has_table_privilege('app_queue', '${table}', 'SELECT') AS can_read,
                 has_table_privilege('app_queue', '${table}', 'INSERT') AS can_write,
                 has_table_privilege('app_queue', '${table}', 'DELETE') AS can_delete`);
        expect({ role, ...rights }).toEqual({ role, can_read: true, can_write: true, can_delete: true });
        await tx.$executeRawUnsafe(`DROP TABLE ${table}`);
      });
    }
    // And the owner's own entry, which is the installer's queue-schema step: it creates pg-boss's objects as the owner.
    await scratch.$executeRawUnsafe('CREATE TABLE pgboss.grant_probe_owner (id integer primary key)');
    const [ownerRights] = await scratch.$queryRawUnsafe<{ can_read: boolean }[]>(`
      SELECT has_table_privilege('app_queue', 'pgboss.grant_probe_owner', 'SELECT') AS can_read`);
    expect(ownerRights.can_read).toBe(true);
    await scratch.$executeRawUnsafe('DROP TABLE pgboss.grant_probe_owner');
  });
});
