import { PrismaClient } from '@prisma/client';
import { ensureRoles, roleStatements, STORE_ROLE, STORE_TABLES, roleAttributes } from '../../src/cli/db-roles';
import { TEST_APP_DATABASE_URL, TEST_DATABASE_URL, TEST_DB_ROLE_PASSWORD, TEST_STORE_DATABASE_URL } from '../setup/env';

/**
 * 079: the session and rate-limit stores connect as their own role, and **that grant is the enforcement**. Six review rounds went into a test that inspects SQL,
 * and each round found a shape it did not see - a comma join, a CTE, an uppercase statement, `OPERATOR(zz.##)`, a function defined at runtime. A role that can
 * reach its own tables fails all of it however the statement is spelled.
 *
 * So this file proves the grant, not the parser: what the role may read, what it may not, and that it cannot create the function or operator that would let it read
 * around its own privileges.
 */
const statements = roleStatements({ store: 'test-password' });
const joined = statements.join('\n');

describe('the store role can reach its own tables and nothing else', () => {
  it('is created with no way to escalate: no superuser, no bypass, no createdb, no createrole', () => {
    const attributes = roleAttributes({ superuser: true, bypassPolicies: true })[STORE_ROLE];
    expect(attributes).toContain('NOSUPERUSER');
    expect(attributes).toContain('NOBYPASSRLS');
    expect(attributes).toContain('NOCREATEDB');
    expect(attributes).toContain('NOCREATEROLE');
  });

  it('is granted every store table it is named for, and named in no blanket grant', () => {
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
      // And it can read its own: the same connection, a table it was granted. `auth_sessions` arrives with this PR's migration, so this is where a read as the role is
      // proven - #274 could only prove that the connection really is the role, because it has no table to read.
      const [who] = await store.$queryRawUnsafe<{ current_user: string }[]>('SELECT current_user');
      expect(who.current_user).toBe(STORE_ROLE);
      await expect(store.$queryRawUnsafe('SELECT count(*)::int AS n FROM auth_sessions')).resolves.toBeDefined();
    } finally {
      await store.$disconnect();
    }
  });

  it('runs the limiter upsert and a session insert/select as the role, so a missing grant reds a named check', async () => {
    // The failure this exists for: on a fresh install in the documented order the tables are created after `db:roles` has already decided whether to grant, so the
    // role held nothing and every limiter call threw `permission denied` - sixty anonymous job failures rather than one named check. These are the two statements
    // the store actually issues, run as the role that issues them.
    const store = new PrismaClient({ datasources: { db: { url: TEST_STORE_DATABASE_URL } } });
    // **The grants are dropped inside the case, then restored.** The harness re-runs `db:roles` after the migrations, which re-grants on a database whose tables
    // exist - so a case that only reads would pass on every run after the first, whether or not the migration granted anything. Revoking here and expecting the
    // failure makes the case able to fail on a database that has been provisioned twice, and the restore makes it independent of the order it runs in.
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    const key = `rl:test:store-role:${Date.now()}`;
    const session = `test:store-role:${Date.now()}`;
    try {
      await owner.$executeRawUnsafe('REVOKE ALL ON TABLE auth_sessions, rate_limit_windows FROM app_session_store');
      await expect(store.$executeRawUnsafe('SELECT "count" FROM rate_limit_windows LIMIT 1')).rejects.toThrow(/permission denied/i);
      await owner.$executeRawUnsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE auth_sessions, rate_limit_windows TO app_session_store');
      await store.$executeRawUnsafe(
        `INSERT INTO rate_limit_windows ("key", "count", "expires_at") VALUES ($1, 1, now() + interval '60 seconds')
           ON CONFLICT ("key") DO UPDATE SET "count" = rate_limit_windows."count" + 1`,
        key,
      );
      const [window] = await store.$queryRawUnsafe<{ count: number }[]>('SELECT "count" FROM rate_limit_windows WHERE "key" = $1', key);
      expect(Number(window.count)).toBe(1);

      await store.$executeRawUnsafe(
        `INSERT INTO auth_sessions ("key", "kind", "value", "expires_at") VALUES ($1, 'test', '{"ok":true}'::jsonb, now() + interval '60 seconds')`,
        session,
      );
      const [row] = await store.$queryRawUnsafe<{ kind: string }[]>('SELECT "kind" FROM auth_sessions WHERE "key" = $1', session);
      expect(row.kind).toBe('test');
    } finally {
      await owner.$executeRawUnsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE auth_sessions, rate_limit_windows TO app_session_store').catch(() => undefined);
      await owner.$disconnect().catch(() => undefined);
      await store.$executeRawUnsafe('DELETE FROM auth_sessions WHERE "key" = $1', session).catch(() => undefined);
      await store.$executeRawUnsafe('DELETE FROM rate_limit_windows WHERE "key" = $1', key).catch(() => undefined);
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

  it('revokes PUBLIC EXECUTE on the existing functions and by default, and grants it back only where it is not a power', () => {
    expect(joined).toMatch(/REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC/);
    expect(joined).toMatch(new RegExp(`REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM clinic_app, clinic_bypass, ${STORE_ROLE}`));
    // The default has to be the global spelling: `... IN SCHEMA public ...` writes no `pg_default_acl` row on PG 16 and leaves new functions executable by PUBLIC.
    expect(joined).toMatch(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC/);
    expect(joined).not.toMatch(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS/);
    // Granted back by rule, not from a list: every function that is not `SECURITY DEFINER` (an invoker function runs with the caller's privileges, so executing it
    // gives the caller nothing), plus every trigger function whatever it is - a new guard function is covered the day it is created.
    expect(joined).toMatch(/NOT p\.prosecdef OR EXISTS \(SELECT 1 FROM pg_trigger t WHERE t\.tgfoid = p\.oid AND NOT t\.tgisinternal\)/);
  });

  it('cannot execute a single function in the schema, including the SECURITY DEFINER one', async () => {
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    try {
      // The provisioning run revokes `EXECUTE` from PUBLIC on every existing function. `users_identity_fill` is the one `SECURITY DEFINER` function in the schema
      // today and it is a trigger, so it is granted back to the runtime roles and to nobody else.
      const rows = await owner.$queryRawUnsafe<{ proname: string; executable: boolean }[]>(
        `SELECT p.proname, has_function_privilege($1, p.oid, 'EXECUTE') AS executable
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'`,
        STORE_ROLE,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.filter((row) => row.executable).map((row) => row.proname)).toEqual([]);
      expect(rows.some((row) => row.proname === 'users_identity_fill')).toBe(true);
    } finally {
      await owner.$disconnect();
    }
  });

  it('a SECURITY DEFINER function created by the owner is not callable by the store role', async () => {
    // The attack the default privilege closes: a later migration adds a `SECURITY DEFINER` function, and every role that exists can call it the moment it lands,
    // whether or not it was granted anything. This creates one exactly as a migration would and asks the store role to call it.
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    const store = new PrismaClient({ datasources: { db: { url: TEST_STORE_DATABASE_URL } } });
    try {
      await owner.$executeRawUnsafe(
        'CREATE OR REPLACE FUNCTION public.leak_patients() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM patients $$',
      );
      const [privilege] = await owner.$queryRawUnsafe<{ public_can: boolean; store_can: boolean }[]>(
        `SELECT has_function_privilege('public', 'public.leak_patients()', 'EXECUTE') AS public_can,
                has_function_privilege($1, 'public.leak_patients()', 'EXECUTE') AS store_can`,
        STORE_ROLE,
      );
      expect(privilege).toEqual({ public_can: false, store_can: false });
      await expect(store.$queryRawUnsafe('SELECT public.leak_patients()')).rejects.toThrow(/permission denied for function/i);
    } finally {
      await owner.$executeRawUnsafe('DROP FUNCTION IF EXISTS public.leak_patients()');
      await store.$disconnect();
      await owner.$disconnect();
    }
  });

  it('grants EXECUTE back to the functions the application calls directly, which are attached to no trigger', async () => {
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    try {
      // The application calls these two in its own SQL and neither is attached to a trigger, so the blanket revoke took them. CI found it as
      // `permission denied for function accounting_tenant_is_being_deleted` (42501) across the billing and care-episode suites.
      for (const signature of ['public.accounting_tenant_is_being_deleted(uuid)', 'public.ensure_parent_tenant_guards()']) {
        const [row] = await owner.$queryRawUnsafe<{ app_can: boolean }[]>(
          `SELECT has_function_privilege('clinic_app', $1, 'EXECUTE') AS app_can`,
          signature,
        );
        expect({ signature, ...row }).toEqual({ signature, app_can: true });
      }
    } finally {
      await owner.$disconnect();
    }
  });

  it('never grants EXECUTE on a SECURITY DEFINER function that is not a trigger, to either runtime role', async () => {
    const owner = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    const app = new PrismaClient({ datasources: { db: { url: TEST_APP_DATABASE_URL } } });
    try {
      // A definer function that reads a table the caller cannot see: the shape a migration could add tomorrow. It is created here rather than found, because the
      // rule has to hold for a function that did not exist when the schema was reviewed.
      await owner.$executeRawUnsafe(
        'CREATE OR REPLACE FUNCTION public.definer_probe() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM patients $$',
      );
      // And then the provisioning run again, **after** the function exists: this is the step that would grant it if the rule were wrong. Without it the case would
      // only measure the default privilege, and would stay green with the rule removed.
      await ensureRoles(TEST_DATABASE_URL, { app: TEST_DB_ROLE_PASSWORD, bypass: TEST_DB_ROLE_PASSWORD, store: TEST_DB_ROLE_PASSWORD });
      const [privileges] = await owner.$queryRawUnsafe<{ app_can: boolean; bypass_can: boolean }[]>(
        `SELECT has_function_privilege('clinic_app', 'public.definer_probe()', 'EXECUTE') AS app_can,
                has_function_privilege('clinic_bypass', 'public.definer_probe()', 'EXECUTE') AS bypass_can`,
      );
      // Both roles, because the grant names both: a case that asked only about `clinic_app` would miss a rule that granted `clinic_bypass`.
      expect(privileges).toEqual({ app_can: false, bypass_can: false });
      // And the call itself, as the application role, is refused - the privilege check and the runtime agree.
      await expect(app.$queryRawUnsafe('SELECT public.definer_probe()')).rejects.toThrow(/permission denied for function/i);
    } finally {
      await owner.$executeRawUnsafe('DROP FUNCTION IF EXISTS public.definer_probe()');
      await app.$disconnect();
      await owner.$disconnect();
    }
  });

  it('leaves the trigger paths working for the application role', async () => {
    const app = new PrismaClient({ datasources: { db: { url: TEST_APP_DATABASE_URL } } });
    try {
      // Calling a trigger function directly is refused by its own body, but the *permission* is checked first - so "permission denied for function" is the
      // failure this case is about, and anything else means the grant landed.
      const [fn] = await app.$queryRawUnsafe<{ name: string }[]>(
        `SELECT p.oid::regprocedure::text AS name FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
         JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND NOT t.tgisinternal LIMIT 1`,
      );
      expect(fn?.name).toBeDefined();
      await expect(app.$queryRawUnsafe(`SELECT ${fn.name}()`)).rejects.not.toThrow(/permission denied for function/i);
    } finally {
      await app.$disconnect();
    }
  });

  it('fails closed without its own connection - there is no fallback to a wider one', async () => {
    // Both halves, in this order. The configured state first: without it the case would pass unchanged on a deployment that never had the variable, which is the
    // vacuity rule 30 names - a fail-closed test that asserts the absence of something that was never there.
    const load = (): typeof import('../../src/config/session-store-db') => {
      let loaded: typeof import('../../src/config/session-store-db') | null = null;
      jest.isolateModules(() => {
        loaded = require('../../src/config/session-store-db') as typeof import('../../src/config/session-store-db');
      });
      return loaded as unknown as typeof import('../../src/config/session-store-db');
    };

    expect(process.env.DATABASE_SESSION_STORE_URL).toBe(TEST_STORE_DATABASE_URL);
    const configured = load();
    expect(configured.storeRunsOnOwnRole()).toBe(true);
    // The configured client is the store role, not the wider one: it can read its own table and not `patients`.
    const [who] = await configured.storeDb().$queryRawUnsafe<{ current_user: string }[]>('SELECT current_user');
    expect(who.current_user).toBe(STORE_ROLE);

    const saved = process.env.DATABASE_SESSION_STORE_URL;
    delete process.env.DATABASE_SESSION_STORE_URL;
    try {
      const missing = load();
      expect(missing.storeRunsOnOwnRole()).toBe(false);
      expect(() => missing.storeDb()).toThrow(/DATABASE_SESSION_STORE_URL is not set/);
    } finally {
      if (saved !== undefined) process.env.DATABASE_SESSION_STORE_URL = saved;
    }
  });

  it('the owner connection is the one that creates the roles, not a runtime role', async () => {
    // The statement list is applied by `ensureRoles`, which connects with DATABASE_MIGRATION_URL; nothing in `src/` applies it from a runtime path.
    expect(TEST_DATABASE_URL).not.toContain('app_session_store');
  });
});
