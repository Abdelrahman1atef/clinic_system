import { PrismaClient } from '@prisma/client';
import { QUEUE_DEFAULT_ROLES, QUEUE_ROLE, QUEUE_SCHEMA, roleAttributes, roleStatements } from '../../src/cli/db-roles';
import { TEST_APP_DATABASE_URL, TEST_DATABASE_URL, TEST_DB_ROLE_PASSWORD, TEST_QUEUE_DATABASE_URL } from '../setup/env';

/**
 * 079 (#279): the queue's connection is narrow by privilege, not by a sentence.
 *
 * `tests/architecture/queue-statement-source.test.ts` asserts that the driver issues no statement of its own and that pg-boss is the only statement source.
 * That is a proxy: it is true until somebody adds one `$queryRaw`. The grant is the enforcement - `app_queue` has DML on `pgboss.*`, `USAGE` on that schema, no
 * `CREATE` in it, and nothing in `public`. A statement that reaches a clinic table fails however it is spelled.
 *
 * This file proves the grant the way the store role's is proven: by connecting as the role and running the query.
 */
const statements = roleStatements({ queue: TEST_DB_ROLE_PASSWORD }).join('\n');

describe('the queue role reaches the queue schema and nothing else (079 #279)', () => {
  it('is created with no way to escalate', () => {
    const attributes = roleAttributes({ superuser: true, bypassPolicies: true })[QUEUE_ROLE];
    expect(attributes).toContain('NOSUPERUSER');
    expect(attributes).toContain('NOBYPASSRLS');
    expect(attributes).toContain('NOCREATEDB');
    expect(attributes).toContain('NOCREATEROLE');
  });

  it('is granted the queue schema and appears in no grant on the clinic schema', () => {
    expect(statements).toMatch(new RegExp(`GRANT USAGE ON SCHEMA ${QUEUE_SCHEMA} TO ${QUEUE_ROLE}`));
    expect(statements).toMatch(new RegExp(`REVOKE CREATE ON SCHEMA ${QUEUE_SCHEMA} FROM ${QUEUE_ROLE}`));
    // The blanket grants are what would hand it every clinic table; it must appear in none of them.
    const blanket = statements.split('\n').filter((statement) => /ON ALL TABLES IN SCHEMA public/.test(statement));
    expect(blanket.length).toBeGreaterThan(0);
    expect(blanket.filter((statement) => statement.includes(QUEUE_ROLE))).toEqual([]);
  });

  it('cannot read a clinic table, and can use its own schema', async () => {
    const queue = new PrismaClient({ datasources: { db: { url: TEST_QUEUE_DATABASE_URL } } });
    try {
      const [who] = await queue.$queryRawUnsafe<{ current_user: string }[]>('SELECT current_user');
      expect(who.current_user).toBe(QUEUE_ROLE);
      await expect(queue.$queryRawUnsafe('SELECT count(*) FROM patients')).rejects.toThrow(/permission denied/i);
      // The schema it works in: USAGE yes, CREATE no - the queue never creates its own objects (the installer does, as the owner).
      const [rights] = await queue.$queryRawUnsafe<{ usage: boolean; create: boolean }[]>(
        `SELECT has_schema_privilege(current_user, '${QUEUE_SCHEMA}', 'USAGE') AS usage, has_schema_privilege(current_user, '${QUEUE_SCHEMA}', 'CREATE') AS "create"`,
      );
      expect(rights).toEqual({ usage: true, create: false });
    } finally {
      await queue.$disconnect();
    }
  });

  it('is named in the default privileges of the role that creates pg-boss tables', async () => {
    // 079 (#279) review: without `FOR ROLE`, a default privilege registers for the role that runs the migration - the owner - while the queue connects
    // as `clinic_app` or `clinic_bypass`. pg-boss then builds its tables as one of those, and `app_queue` would hold nothing on them: a fresh install
    // broken in exactly the way #288 was, with a boot failure that names no cause. The catalog is the assertion because the entry, not the statement, is
    // what decides who gets the grant.
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    try {
      const rows = await owner.$queryRawUnsafe<{ role: string; acl: string }[]>(
        `SELECT d.defaclrole::regrole::text AS role, d.defaclacl::text AS acl
           FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
          WHERE n.nspname = '${QUEUE_SCHEMA}' AND d.defaclobjtype = 'r'`,
      );
      for (const connecting of QUEUE_DEFAULT_ROLES) {
        const entry = rows.find((row) => row.role === connecting);
        expect({ role: connecting, namesAppQueue: entry?.acl.includes(`${QUEUE_ROLE}=arwd`) ?? false }).toEqual({ role: connecting, namesAppQueue: true });
      }
    } finally {
      await owner.$disconnect();
    }
  });

  it('can use a queue table created by the role the queue connects as', async () => {
    // The table is created by `clinic_app` - the role `shared/queue.pg.ts` connects as today - because that is the creator a fresh install has: pg-boss
    // builds its tables as the role that connects, not as the owner. Creating it as the owner would prove the one path that never runs.
    const app = new PrismaClient({ datasources: { db: { url: TEST_APP_DATABASE_URL } } });
    const queue = new PrismaClient({ datasources: { db: { url: TEST_QUEUE_DATABASE_URL } } });
    try {
      await app.$executeRawUnsafe('DROP TABLE IF EXISTS pgboss.role_probe');
      await app.$executeRawUnsafe('CREATE TABLE pgboss.role_probe (id int PRIMARY KEY, note text)');

      await expect(queue.$executeRawUnsafe(`INSERT INTO pgboss.role_probe (id, note) VALUES (1, 'q')`)).resolves.toBeDefined();
      const [row] = await queue.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM pgboss.role_probe');
      expect(row.n).toBe(1);
      await expect(queue.$executeRawUnsafe(`UPDATE pgboss.role_probe SET note = 'r' WHERE id = 1`)).resolves.toBeDefined();
      await expect(queue.$executeRawUnsafe('DELETE FROM pgboss.role_probe WHERE id = 1')).resolves.toBeDefined();

      // And it cannot create one itself: the `REVOKE CREATE` keeps the connecting roles the only creators in this schema.
      await expect(queue.$executeRawUnsafe('CREATE TABLE pgboss.role_probe_2 (id int)')).rejects.toThrow(/permission denied/i);
    } finally {
      await app.$executeRawUnsafe('DROP TABLE IF EXISTS pgboss.role_probe, pgboss.role_probe_2').catch(() => undefined);
      await queue.$disconnect();
      await app.$disconnect();
    }
  });
});
