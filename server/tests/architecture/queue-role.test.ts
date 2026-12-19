import { PrismaClient } from '@prisma/client';
import { QUEUE_ROLE, QUEUE_SCHEMA, roleAttributes, roleStatements } from '../../src/cli/db-roles';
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

  it('can use the queue schema, including a table created after the migration', async () => {
    // The installer's case, and the one `ALTER DEFAULT PRIVILEGES` exists for: a table created by the migration owner **after** the grant ran. Nothing in
    // this harness creates pg-boss's own tables (that is the `queue-driver` job's database), so asserting on them would pass while proving nothing.
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    const queue = new PrismaClient({ datasources: { db: { url: TEST_QUEUE_DATABASE_URL } } });
    try {
      await owner.$executeRawUnsafe('DROP TABLE IF EXISTS pgboss.role_probe');
      await owner.$executeRawUnsafe('CREATE TABLE pgboss.role_probe (id int PRIMARY KEY, note text)');

      // DML as the queue role: all four statements, on a table it does not own.
      await expect(queue.$executeRawUnsafe(`INSERT INTO pgboss.role_probe (id, note) VALUES (1, 'q')`)).resolves.toBeDefined();
      const [row] = await queue.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM pgboss.role_probe');
      expect(row.n).toBe(1);
      await expect(queue.$executeRawUnsafe(`UPDATE pgboss.role_probe SET note = 'r' WHERE id = 1`)).resolves.toBeDefined();
      await expect(queue.$executeRawUnsafe('DELETE FROM pgboss.role_probe WHERE id = 1')).resolves.toBeDefined();

      // And it cannot create one itself: the `REVOKE CREATE` is what keeps the installer the only source of objects in this schema.
      await expect(queue.$executeRawUnsafe('CREATE TABLE pgboss.role_probe_2 (id int)')).rejects.toThrow(/permission denied/i);

      // The negative half, and the one that makes the positive half mean something: a table created in the same schema by a role whose default
      // privileges do not name `app_queue` (`clinic_app` grants `clinic_bypass`, from the queue-schema migration) is refused. So the INSERT above
      // succeeded because of the owner's default privilege, not because the role can write anything it finds in `pgboss`.
      const app = new PrismaClient({ datasources: { db: { url: TEST_APP_DATABASE_URL } } });
      try {
        await app.$executeRawUnsafe('DROP TABLE IF EXISTS pgboss.role_probe_uncovered');
        await app.$executeRawUnsafe('CREATE TABLE pgboss.role_probe_uncovered (id int)');
        await expect(queue.$executeRawUnsafe('INSERT INTO pgboss.role_probe_uncovered (id) VALUES (1)')).rejects.toThrow(/permission denied/i);
      } finally {
        await app.$executeRawUnsafe('DROP TABLE IF EXISTS pgboss.role_probe_uncovered').catch(() => undefined);
        await app.$disconnect();
      }
    } finally {
      await owner.$executeRawUnsafe('DROP TABLE IF EXISTS pgboss.role_probe, pgboss.role_probe_2').catch(() => undefined);
      await queue.$disconnect();
      await owner.$disconnect();
    }
  });
});
