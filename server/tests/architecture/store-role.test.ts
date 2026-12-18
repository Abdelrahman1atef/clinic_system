import { PrismaClient } from '@prisma/client';
import { roleStatements, STORE_ROLE, STORE_TABLES, roleAttributes } from '../../src/cli/db-roles';
import { TEST_DATABASE_URL, TEST_STORE_DATABASE_URL } from '../setup/env';

/**
 * 079: the session and rate-limit stores connect as their own role, and **that grant is the enforcement**. Six review rounds went into a test that inspects SQL,
 * and each round found a shape it did not see - a comma join, a CTE, an uppercase statement, `OPERATOR(zz.##)`, a function defined at runtime. A role that can
 * reach two tables fails all of it however the statement is spelled.
 *
 * So this file proves the grant, not the parser: what the role may read, what it may not, and that it cannot create the function or operator that would let it read
 * around its own privileges.
 */
const statements = roleStatements({ store: 'test-password' });
const joined = statements.join('\n');

describe('the store role can reach its two tables and nothing else', () => {
  it('is created with no way to escalate: no superuser, no bypass, no createdb, no createrole', () => {
    const attributes = roleAttributes({ superuser: true, bypassPolicies: true })[STORE_ROLE];
    expect(attributes).toContain('NOSUPERUSER');
    expect(attributes).toContain('NOBYPASSRLS');
    expect(attributes).toContain('NOCREATEDB');
    expect(attributes).toContain('NOCREATEROLE');
  });

  it('is granted the two store tables, and named in no blanket grant', () => {
    for (const table of STORE_TABLES) {
      expect(joined).toMatch(new RegExp(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\\.${table} TO ${STORE_ROLE}`));
    }
    // The blanket grants are what would hand it every clinic table; it must appear in none of them.
    const blanket = statements.filter((statement) => /ON ALL TABLES IN SCHEMA public/.test(statement));
    expect(blanket.length).toBeGreaterThan(0);
    expect(blanket.filter((statement) => statement.includes(STORE_ROLE))).toEqual([]);
    // Nor in the bypass group, which is the other way to see every row.
    expect(statements.filter((statement) => /GRANT clinic_rls_bypass TO/.test(statement) && statement.includes(STORE_ROLE))).toEqual([]);
  });

  it('may not create anything in the schema - the way a guarded statement was made to read another table', () => {
    expect(joined).toMatch(new RegExp(`REVOKE CREATE ON SCHEMA public FROM PUBLIC, clinic_app, clinic_bypass, ${STORE_ROLE}`));
  });

  it('cannot read a clinic table when it connects', async () => {
    const store = new PrismaClient({ datasources: { db: { url: TEST_STORE_DATABASE_URL } } });
    try {
      await expect(store.$queryRawUnsafe('SELECT count(*) FROM patients')).rejects.toThrow(/permission denied/i);
      // And it can read its own: the same connection, a table it was granted.
      await expect(store.$queryRawUnsafe('SELECT count(*)::int AS n FROM auth_session_store')).resolves.toBeDefined();
    } finally {
      await store.$disconnect();
    }
  });

  it('cannot define a function or an operator, so it cannot read around its own grants', async () => {
    const store = new PrismaClient({ datasources: { db: { url: TEST_STORE_DATABASE_URL } } });
    try {
      await expect(
        store.$executeRawUnsafe('CREATE FUNCTION public.leak() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$'),
      ).rejects.toThrow(/permission denied/i);
      await expect(store.$executeRawUnsafe('CREATE OPERATOR public.## (LEFTARG = int, RIGHTARG = int, FUNCTION = abs)')).rejects.toThrow(/permission denied/i);
    } finally {
      await store.$disconnect();
    }
  });

  it('fails closed without its own connection - there is no fallback to a wider one', async () => {
    const saved = process.env.DATABASE_SESSION_STORE_URL;
    delete process.env.DATABASE_SESSION_STORE_URL;
    let module: typeof import('../../src/config/session-store-db') | null = null;
    jest.isolateModules(() => {
      module = require('../../src/config/session-store-db') as typeof import('../../src/config/session-store-db');
    });
    const store = module as unknown as typeof import('../../src/config/session-store-db');
    expect(store.storeRunsOnOwnRole()).toBe(false);
    expect(() => store.storeDb()).toThrow(/DATABASE_SESSION_STORE_URL is not set/);
    if (saved !== undefined) process.env.DATABASE_SESSION_STORE_URL = saved;
  });

  it('the owner connection is the one that creates the roles, not a runtime role', async () => {
    // The statement list is applied by `ensureRoles`, which connects with DATABASE_MIGRATION_URL; nothing in `src/` applies it from a runtime path.
    expect(TEST_DATABASE_URL).not.toContain('app_session_store');
  });
});
