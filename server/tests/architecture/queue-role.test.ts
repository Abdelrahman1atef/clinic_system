import { PrismaClient } from '@prisma/client';
import { QUEUE_ROLE, QUEUE_SCHEMA, roleAttributes, roleStatements } from '../../src/cli/db-roles';
import { TEST_DATABASE_URL, TEST_DB_ROLE_PASSWORD, TEST_QUEUE_DATABASE_URL } from '../setup/env';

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

  it('can read the queue tables once they exist', async () => {
    // The tables are pg-boss's, created by its installer rather than by a migration; on a database where it has not run there is nothing to read yet, and
    // the assertion says so instead of passing on an empty set.
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    const queue = new PrismaClient({ datasources: { db: { url: TEST_QUEUE_DATABASE_URL } } });
    try {
      const [present] = await owner.$queryRawUnsafe<{ present: boolean }[]>(`SELECT to_regclass('${QUEUE_SCHEMA}.queue') IS NOT NULL AS present`);
      if (!present.present) {
        console.log(`  ..  ${QUEUE_SCHEMA}.queue does not exist in this database yet: the installer has not run pg-boss`);
        return;
      }
      await expect(queue.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${QUEUE_SCHEMA}.queue`)).resolves.toBeDefined();
    } finally {
      await queue.$disconnect();
      await owner.$disconnect();
    }
  });
});
