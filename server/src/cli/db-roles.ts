import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';
import { expandReferences } from '../config/expand-env';

/**
 * 028 (research R1): creates / refreshes the application roles of row-level security through the owner
 * connection — the same statements as prisma/roles.sql, for environments without `psql` (development, the test
 * global setup, the deploy `migrate` job via dist/cli/db-roles.js). `npm run db:roles [-- --url <owner-url>]`; passwords from DB_APP_PASSWORD / DB_BYPASS_PASSWORD / DB_STORE_PASSWORD / DB_QUEUE_PASSWORD.
 *
 * D3 P1 (managed PostgreSQL without a superuser or BYPASSRLS): the cross-organisation roles no longer depend on the `BYPASSRLS`
 * attribute, which managed services refuse to hand out. A NOLOGIN group role `clinic_rls_bypass` has one permissive policy on every
 * table under row-level security (`rls_bypass`, USING (true) WITH CHECK (true) - created by the migrations, never by this script);
 * `clinic_bypass` and the migration owner are members,
 * `clinic_app` never is. Permissive policies combine with OR, so members see every row and everyone else stays held to
 * `tenant_isolation`. Attributes that only a superuser may name (SUPERUSER, BYPASSRLS) are named only when the owner connection is one.
 */
export interface RolePasswords {
  app?: string;
  bypass?: string;
  /** 079: the store role's password - a role that can reach its own store tables (`STORE_TABLES`) and nothing else. */
  store?: string;
  /** 079 (#279): the queue role's password - a role that can reach the `pgboss` schema and nothing else. */
  queue?: string;
}

/**
 * 079: the role the session and rate-limit stores connect as. It is the structural answer to a guard that kept losing: a validator has to keep being right,
 * a grant does not. `SELECT/INSERT/UPDATE/DELETE` on the two store tables, `USAGE` on the schema, and nothing else - no read of `patients`, no `CREATE`, no
 * membership in the bypass group, so it cannot define a function or an operator to read around its own grants.
 */
export const STORE_ROLE = 'app_session_store';
export const STORE_TABLES = ['auth_sessions', 'rate_limit_windows', 'runtime_locks', 'idempotency_records'] as const;

/**
 * 079 (#279): the role the queue connects as. The queue is cross-tenant by nature - one worker drains every clinic's jobs - so it cannot be scoped like the
 * stores, but it does not have to be the bypass role either: every statement it runs comes from pg-boss inside the `pgboss` schema, so `SELECT, INSERT, UPDATE,
 * DELETE` there and nothing else is the grant that matches what it actually does. `USAGE` on the schema, no `CREATE` on it, and no membership in the bypass
 * group: a queue that is compromised can read job rows, not a clinic table.
 */
export const QUEUE_ROLE = 'app_queue';
export const QUEUE_SCHEMA = 'pgboss';
/** The roles that can connect as the queue today, and therefore the roles that create pg-boss's tables - each needs its own default privilege entry. */
export const QUEUE_DEFAULT_ROLES = ['clinic_app', 'clinic_bypass'] as const;

/** What the owner connection is, and whether every table under row-level security already carries its `rls_bypass` policy. */
export interface RoleContext {
  /** The owner connection is a superuser - only then may SUPERUSER / BYPASSRLS be named. */
  superuser: boolean;
  /** Every table under row-level security has its `rls_bypass` policy - only then may a superuser-owned database drop BYPASSRLS. */
  bypassPolicies: boolean;
}

/** The group role every cross-organisation connection belongs to (and the application role never does). */
export const BYPASS_GROUP = 'clinic_rls_bypass';

const literal = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/**
 * The attributes of each role for this owner connection. A non-superuser owner (a managed service) may not name SUPERUSER or
 * BYPASSRLS - `CREATE ROLE` gives NOSUPERUSER NOBYPASSRLS by default, and `ALTER ROLE ... NOSUPERUSER` is refused - so it names neither.
 * A superuser keeps BYPASSRLS on `clinic_bypass` until the policies exist (the migrations create them), then drops it: the policy is the
 * one bypass mechanism from then on.
 */
export const roleAttributes = (
  context: RoleContext,
): Record<'clinic_app' | 'clinic_bypass' | typeof BYPASS_GROUP | typeof STORE_ROLE | typeof QUEUE_ROLE, string> => {
  if (!context.superuser) {
    return {
      clinic_app: 'LOGIN NOCREATEDB NOCREATEROLE',
      clinic_bypass: 'LOGIN NOCREATEDB NOCREATEROLE',
      [BYPASS_GROUP]: 'NOLOGIN NOCREATEDB NOCREATEROLE',
      [STORE_ROLE]: 'LOGIN NOCREATEDB NOCREATEROLE',
      [QUEUE_ROLE]: 'LOGIN NOCREATEDB NOCREATEROLE',
    };
  }
  return {
    clinic_app: 'LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
    clinic_bypass: `LOGIN NOSUPERUSER ${context.bypassPolicies ? 'NOBYPASSRLS' : 'BYPASSRLS'} NOCREATEDB NOCREATEROLE`,
    [BYPASS_GROUP]: 'NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
    // 079: `NOCREATEROLE` matters as much as the grants - a role that can create a function or an operator can read around its own privileges.
    [STORE_ROLE]: 'LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
    [QUEUE_ROLE]: 'LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
  };
};

/**
 * Finish plan B4 (audit SEC-07 / C1-02, C2-18): tables only the platform side touches - the operator accounts (password hashes,
 * sealed factors), passkeys, settings, the operator audit trail, leads and demo requests (prospect data), the payment gateway's
 * callbacks and the restore drills. Every platform module reaches them through the audited bypass client (checked: none of the
 * clinic modules reads or writes them with the application client), so the application role holds no privilege on them at all - an
 * injection in the clinic realm cannot read an operator's password hash. Taken back after the blanket grant, as `identities` is.
 */
export const PLATFORM_ONLY_TABLES = [
  'platform_admins',
  'platform_passkeys',
  'platform_settings',
  'platform_audit_logs',
  'leads',
  'lead_events',
  'demo_requests',
  'specialty_requests',
  'gateway_events',
  'restore_drills'
] as const;

/**
 * Spec §17 rule 1 (audit C1-14 follow-up): audit entries are written and read, never changed. The immutability trigger refuses an UPDATE or a
 * DELETE, and the application role no longer holds either privilege, so a statement that reached the table through a different door (a changed
 * trigger, a replica role) is still refused by the grants. No code in `src/` updates or deletes an audit row; the foreign keys' SET NULL actions
 * run as the table owner, not as the application role, so they do not need the grants (and the trigger refuses them as before).
 */
export const APPEND_ONLY_TABLES = ['audit_logs'] as const;
/**
 * The audited cross-organisation role is held to the same rule on both audit trails (the clinic's and the operator's, spec §17 rule 8): both
 * tables have immutability triggers, so no UPDATE or DELETE can succeed for any role today, nothing depends on these privileges, and no code in
 * `src/` or `scripts/` updates or deletes a row of either. SELECT and INSERT stay.
 *
 */
export const BYPASS_APPEND_ONLY_TABLES = ['audit_logs', 'platform_audit_logs'] as const;
/**
 * T071-02 (079 WP-05): the record of what a backup run did. The same rule as the audit trails and a different reason - a run is appended by the
 * backup container and never rewritten, so a record cannot be edited into a better one. `clinic_app` is closed out of the table entirely (below);
 * this is the half that keeps the writing connection honest, and the half `rls-check` was not auditing (#226). TRUNCATE goes too: it skips every
 * row trigger, which is the one way an append-only table can still be emptied.
 */
export const BYPASS_APPEND_ONLY_RECORDS = ['backup_runs'] as const;
/**
 * Tables `clinic_bypass` may read and never write: the row that says whether the installation is frozen (T039-01) and the custody record for the
 * backup key (T038-02). The CLI that writes them runs on the owner connection, and the screen that shows them is a read - so the connection
 * `backup.sh` and the application's audited client share has no business writing either. Both revokes are below, against `clinic_app` as well,
 * because a guarantee that holds on one of the two connections the application holds is not a guarantee (#226).
 */
/**
 * T132 (079 WP-04): the transfer record and the table that says which certificate is current. Added to this list for the same reason as the
 * freeze: a host the record demotes runs as an application role, so a row it can reach is not evidence. The promotion writes them on the owner
 * connection, and the record's own rule (`installation-transfer.ts`, `canWriteRecord`) refuses the demoted thumbprint as well - the grant and
 * the rule are the two halves, and neither is trusted alone.
 */
export const BYPASS_READ_ONLY_TABLES = ['installation_states', 'backup_key_custody_records', 'installation_transfers', 'installation_certificates'] as const;
/**
 * 063 hardening (review item h): a signed e-invoice document is a tax record - the application role may read, insert and update its bookkeeping, never delete it
 * (a bug or an injection in the clinic realm cannot remove one). The clinic's own deletion (data lifecycle) removes them through the audited bypass client.
 */
export const NO_DELETE_TABLES = ['einvoice_documents'] as const;

const ensureRole = (role: string, attributes: string): string =>
  `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} ${attributes}; ELSE ALTER ROLE ${role} ${attributes}; END IF; END $$`;

/** The group role that carries the bypass policies (created before any policy names it). */
export const groupRoleStatements = (context: RoleContext): string[] => [ensureRole(BYPASS_GROUP, roleAttributes(context)[BYPASS_GROUP])];

export const roleStatements = (passwords: RolePasswords, context: RoleContext = { superuser: true, bypassPolicies: false }): string[] => {
  const attributes = roleAttributes(context);
  const statements: string[] = [...groupRoleStatements(context)];
  for (const role of ['clinic_app', 'clinic_bypass', STORE_ROLE, QUEUE_ROLE] as const) statements.push(ensureRole(role, attributes[role]));
  if (passwords.app) statements.push(`ALTER ROLE clinic_app PASSWORD ${literal(passwords.app)}`);
  if (passwords.bypass) statements.push(`ALTER ROLE clinic_bypass PASSWORD ${literal(passwords.bypass)}`);
  if (passwords.store) statements.push(`ALTER ROLE ${STORE_ROLE} PASSWORD ${literal(passwords.store)}`);
  if (passwords.queue) statements.push(`ALTER ROLE ${QUEUE_ROLE} PASSWORD ${literal(passwords.queue)}`);
  statements.push(
    // D3 P1: who bypasses the tenant policies - the audited client and the migration owner (its data steps read every clinic's rows); never the application role.
    // 068 (MVP v1.67 P58): PG16 CREATEROLE auto-grants ADMIN but INHERIT FALSE; MEMBER is not effective USAGE.
    // Re-grant existing memberships too. Dynamic SQL keeps the PG16 syntax out of the PG15 parser.
    `DO $$ BEGIN IF current_setting('server_version_num')::int >= 160000 THEN EXECUTE 'GRANT ${BYPASS_GROUP} TO clinic_bypass WITH INHERIT TRUE'; EXECUTE format('GRANT ${BYPASS_GROUP} TO %I WITH INHERIT TRUE', current_user); ELSE GRANT ${BYPASS_GROUP} TO clinic_bypass; EXECUTE format('GRANT ${BYPASS_GROUP} TO %I', current_user); END IF; END $$`,
    `REVOKE ${BYPASS_GROUP} FROM clinic_app`,
    'GRANT USAGE ON SCHEMA public TO clinic_app, clinic_bypass',
    // 079: the store role gets the schema and its own tables (`STORE_TABLES`), and is deliberately absent from every blanket grant below.
    `GRANT USAGE ON SCHEMA public TO ${STORE_ROLE}`,
    // 079 (#279): the queue role reaches the queue's schema and nothing in `public`. Every grant is guarded on the schema existing, because a database whose
    // migrations ran before the queue schema did must not fail here - `prisma migrate deploy` runs this file's statements only through `db:roles`, and a bare
    // deploy has no pgboss schema yet.
    // `EXECUTE`, not the statements themselves: PL/pgSQL parses a block's statements when the block is compiled, so a literal `GRANT ... ON SCHEMA pgboss`
    // fails on a database that has no `pgboss` yet even though the `IF` would have skipped it. Dynamic SQL defers that parse to execution, inside the guard.
    `DO $$ BEGIN IF EXISTS (SELECT FROM pg_namespace WHERE nspname = '${QUEUE_SCHEMA}') THEN EXECUTE 'GRANT USAGE ON SCHEMA ${QUEUE_SCHEMA} TO ${QUEUE_ROLE}'; EXECUTE 'REVOKE CREATE ON SCHEMA ${QUEUE_SCHEMA} FROM ${QUEUE_ROLE}'; EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${QUEUE_SCHEMA} TO ${QUEUE_ROLE}'; EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${QUEUE_SCHEMA} TO ${QUEUE_ROLE}'; EXECUTE 'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${QUEUE_SCHEMA} TO ${QUEUE_ROLE}'; END IF; END $$`,
    // **The backup's role reads the queue's schema, and only reads it.** `deploy/backup/backup.sh` dumps the whole database as `clinic_bypass`; without this
    // grant pg_dump stops at `pgboss.version` with `42501 permission denied` and no backup is written at all (CI, the first run of #279 part 2). The
    // alternative was `--exclude-schema=pgboss`, which was rejected: `pgboss` holds schedules, retries and the dead-letter set, and an excluded schema does
    // not look like a gap in a dump - it looks like a complete backup. Read-only, so the queue stays narrow: `app_queue` still cannot read a clinic table, and
    // this role still cannot write a job.
    `DO $$ BEGIN IF EXISTS (SELECT FROM pg_namespace WHERE nspname = '${QUEUE_SCHEMA}') THEN EXECUTE 'GRANT USAGE ON SCHEMA ${QUEUE_SCHEMA} TO clinic_bypass'; EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA ${QUEUE_SCHEMA} TO clinic_bypass'; EXECUTE 'GRANT SELECT ON ALL SEQUENCES IN SCHEMA ${QUEUE_SCHEMA} TO clinic_bypass'; END IF; END $$`,
    // 079 (#279): **`FOR ROLE` is the whole point.** Without it a default privilege registers for the role that runs this file - the owner - while the
    // queue connects as `clinic_app` or `clinic_bypass`, so pg-boss builds its tables as one of those and `app_queue` would hold nothing on them. Each
    // connecting role gets its own entry, and the owner keeps one for the installer step that creates the schema's objects as the owner.
    ...QUEUE_DEFAULT_ROLES.flatMap((role) => [
      `DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') AND EXISTS (SELECT FROM pg_namespace WHERE nspname = '${QUEUE_SCHEMA}') THEN EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE ${role} IN SCHEMA ${QUEUE_SCHEMA} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${QUEUE_ROLE}'; EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE ${role} IN SCHEMA ${QUEUE_SCHEMA} GRANT USAGE, SELECT ON SEQUENCES TO ${QUEUE_ROLE}'; EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE ${role} IN SCHEMA ${QUEUE_SCHEMA} GRANT EXECUTE ON FUNCTIONS TO ${QUEUE_ROLE}'; END IF; END $$`,
    ]),
    // The owner's own entry, guarded like the others: `db:roles` runs **before** the migrations, so on a fresh database the schema does not exist yet and
    // an unguarded `ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss` fails the whole run - which is exactly how this PR first went red on every shard.
    `DO $$ BEGIN IF EXISTS (SELECT FROM pg_namespace WHERE nspname = '${QUEUE_SCHEMA}') THEN EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA ${QUEUE_SCHEMA} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${QUEUE_ROLE}'; EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA ${QUEUE_SCHEMA} GRANT USAGE, SELECT ON SEQUENCES TO ${QUEUE_ROLE}'; EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA ${QUEUE_SCHEMA} GRANT EXECUTE ON FUNCTIONS TO ${QUEUE_ROLE}'; EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA ${QUEUE_SCHEMA} GRANT SELECT ON TABLES TO clinic_bypass'; EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA ${QUEUE_SCHEMA} GRANT SELECT ON SEQUENCES TO clinic_bypass'; END IF; END $$`,
    ...STORE_TABLES.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.${table} TO ${STORE_ROLE}; END IF; END $$`),
    // No runtime role may create anything in the schema: a role that can define a function or an operator can read around its own grants, which is exactly how
    // a guarded statement was made to read another table during review. PG15+ removes this from PUBLIC; naming the roles makes it explicit and survives an
    // older server.
    `REVOKE CREATE ON SCHEMA public FROM PUBLIC, clinic_app, clinic_bypass, ${STORE_ROLE}`,
    // 079: `EXECUTE` on a function is granted to `PUBLIC` by default, so a `SECURITY DEFINER` function is callable by every role the moment it exists - including
    // one that reads a table the caller cannot see. The default is revoked for future functions, and `PUBLIC` loses it on the existing ones.
    'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC',
    `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM clinic_app, clinic_bypass, ${STORE_ROLE}`,
    // Measured on PG 16.2: the schema-scoped spelling (`... IN SCHEMA public ...`) is a silent no-op for functions - it writes no `pg_default_acl` row and a
    // function created afterwards is still executable by `PUBLIC`. The global spelling does write the row, so it is the one used here.
    'ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC',
    // ...and then granted back by what actually needs it, which is two things and not one. A trigger function's `EXECUTE` is checked against the role running the
    // DML, so the runtime roles need it on every function attached to a trigger (the immutability and accounting guards - without this, every guarded write fails).
    // And the application calls a few functions directly in its own SQL (`accounting_tenant_is_being_deleted`, `ensure_parent_tenant_guards`), which are not attached
    // to a trigger and lost `EXECUTE` with the blanket revoke: CI caught that as `permission denied for function accounting_tenant_is_being_deleted` (42501) across
    // the billing and care-episode suites.
    //
    // The line is drawn at `SECURITY DEFINER`, because that is the only attribute that makes `EXECUTE` a grant of power: an invoker function runs with the caller's
    // privileges, so letting the caller execute it gives it nothing it could not already do. So: every function that is not `SECURITY DEFINER`, plus every trigger
    // function whatever it is.
    `DO $$ DECLARE fn record; BEGIN
       FOR fn IN SELECT DISTINCT p.oid::regprocedure AS signature
                 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public'
                   AND (NOT p.prosecdef OR EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgfoid = p.oid AND NOT t.tgisinternal)) LOOP
         EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO clinic_app, clinic_bypass', fn.signature);
         EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', fn.signature, current_user);
       END LOOP;
     END $$`,
    // The store role gets `EXECUTE` only on a trigger function attached to its own tables, and on nothing else. If they carry none - which is the position we
    // want - it holds no `EXECUTE` in the schema at all.
    // In that position a function call added to the store later fails with `permission denied for function`, which is the right direction and a confusing symptom: the
    // fix is to attach it to a trigger or grant it here, never to give the role `EXECUTE` on the schema.
    `DO $$ DECLARE fn record; BEGIN
       FOR fn IN SELECT DISTINCT p.oid::regprocedure AS signature
                 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                 JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'public' AND NOT t.tgisinternal
                   AND c.relname IN (${STORE_TABLES.map((table) => `'${table}'`).join(', ')}) LOOP
         EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ${STORE_ROLE}', fn.signature);
       END LOOP;
     END $$`,
    'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app, clinic_bypass',
    'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app, clinic_bypass',
    'ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clinic_app, clinic_bypass',
    'ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO clinic_app, clinic_bypass',
    // 035 (research R13): a person's sign-in (password hash, factor) is never readable by the application role — taken
    // back after the blanket grant above, once the table exists.
    `DO $$ BEGIN IF to_regclass('public.identities') IS NOT NULL THEN REVOKE ALL ON TABLE public.identities FROM clinic_app; END IF; END $$`,
    ...PLATFORM_ONLY_TABLES.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN REVOKE ALL ON TABLE public.${table} FROM clinic_app; END IF; END $$`),
    ...NO_DELETE_TABLES.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN REVOKE DELETE ON TABLE public.${table} FROM clinic_app; END IF; END $$`),
    // The permission catalogue is global: the application role reads it, and only the boot sync (bypass role) writes it.
    `DO $$ BEGIN IF to_regclass('public.permissions') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.permissions FROM clinic_app; END IF; END $$`,
    // T039-01 and T038-02 (079 WP-05): the tables the installation writes and the application only reads - the row that says whether it is frozen,
    // and the custody record for the backup key. Both application roles lose the writes: an application that can lift its own freeze has no freeze,
    // and `clinic_bypass` matters as much as `clinic_app` because the blanket grant above names both and the default privileges make that true of
    // tables a later migration adds - so revoking from one connection would leave the guarantee true of one connection only. Read stays: the
    // middleware's guard and the clinic's screen are reads. The CLIs that write these tables run on the owner connection. Guarded with to_regclass
    // because this CLI runs before the first migration on a fresh database. Generated from the constant, so a table added to it is narrowed here
    // and audited by `rls-check` without a second edit.
    ...BYPASS_READ_ONLY_TABLES.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.${table} FROM clinic_app, clinic_bypass; END IF; END $$`),
    // T071-02 (079 WP-05): what a backup run did. The application role reads it (the clinic's screen) and may not write it - a row the
    // application can author is a row the application can make say the backup succeeded. The backup container writes it through
    // `clinic_bypass`, so the bypass role keeps INSERT and loses UPDATE, DELETE and TRUNCATE: a record of runs is appended to, not rewritten.
    // The limit of that guarantee, said plainly: `clinic_bypass` is also the application's audited bypass client, so this is a statement about
    // `clinic_app` only. Code that reaches `bypassDb` could insert a success row; nothing in the application does, and the audit trail is what
    // would show it if something did.
    `DO $$ BEGIN IF to_regclass('public.backup_runs') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.backup_runs FROM clinic_app; END IF; END $$`,
    // The migration ledger is read (the readiness and billing checks look a migration up) and never written by the application role.
    `DO $$ BEGIN IF to_regclass('public._prisma_migrations') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public._prisma_migrations FROM clinic_app; END IF; END $$`,
    // The audit trail is append-only for the application role (spec §17 rule 1).
    ...APPEND_ONLY_TABLES.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN REVOKE UPDATE, DELETE ON TABLE public.${table} FROM clinic_app; END IF; END $$`),
    ...BYPASS_APPEND_ONLY_TABLES.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN REVOKE UPDATE, DELETE ON TABLE public.${table} FROM clinic_bypass; END IF; END $$`),
    ...BYPASS_APPEND_ONLY_RECORDS.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.${table} FROM clinic_bypass; END IF; END $$`),
  );
  return statements;
};

/**
 * True when the database has at least one table under row-level security AND every such table has its `rls_bypass` policy. An empty database
 * (a restore target - restore.sh runs db-roles before pg_restore) has no such table, so "every table has it" would be vacuously true there;
 * roles are cluster-wide, so BYPASSRLS must never be dropped on that evidence.
 */
const READY_QUERY = `SELECT (
    EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity)
    AND NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
        AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass')
    )
  ) AS ready`;

type Owner = Pick<PrismaClient, '$executeRawUnsafe' | '$queryRawUnsafe'>;

/** Whether the connected database has row-level-security tables and every one of them carries its `rls_bypass` policy (read-only). */
export const bypassPoliciesReady = async (owner: Pick<PrismaClient, '$queryRawUnsafe'>): Promise<boolean> => {
  const [state] = await owner.$queryRawUnsafe<{ ready: boolean }[]>(READY_QUERY);
  return state?.ready === true;
};

const run = async (owner: Owner, statements: string[]): Promise<void> => {
  for (const statement of statements) {
    // CI shards prepare their databases concurrently on one server; role changes are cluster-wide and can collide.
    for (let attempt = 1; ; attempt++) {
      try {
        await owner.$executeRawUnsafe(statement);
        break;
      } catch (err) {
        if (attempt >= 5 || !/concurrently updated|already exists|deadlock/i.test(String(err))) throw err;
        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
  }
};

/** Runs the role statements as the owner behind `ownerUrl`. Safe to repeat. */
export const ensureRoles = async (ownerUrl: string, passwords: RolePasswords): Promise<void> => {
  const owner = new PrismaClient({ datasourceUrl: ownerUrl });
  try {
    const [who] = await owner.$queryRawUnsafe<{ superuser: boolean }[]>('SELECT rolsuper AS superuser FROM pg_roles WHERE rolname = current_user');
    const superuser = who?.superuser === true;
    // Policies are schema: they come from the migrations only (the migration that adds a tenant table adds its rls_bypass policy). The
    // group role must exist before the first of them (the migration creates it too, so a bare `prisma migrate deploy` works); BYPASSRLS
    // goes only once every table under row-level security has its policy.
    await run(owner, groupRoleStatements({ superuser, bypassPolicies: false }));
    const ready = await bypassPoliciesReady(owner);
    // DB_KEEP_BYPASSRLS=true leaves the attribute on clinic_bypass (a role is cluster-wide: development and test servers hold several databases,
    // not all migrated yet). Production has one database per cluster and takes the default.
    const dropAttribute = ready && process.env.DB_KEEP_BYPASSRLS !== 'true';
    await run(owner, roleStatements(passwords, { superuser, bypassPolicies: dropAttribute }));
  } finally {
    await owner.$disconnect();
  }
};

/**
 * The owner connection: `--url`, else `DATABASE_MIGRATION_URL`. The shipped `.env.example` writes those URLs as templates
 * (`postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/...`) and the server expands them in `config/env.ts`; this
 * CLI read the value raw and handed Prisma the literal `${...}`, which fails on a fresh clone with "invalid port number in
 * database URL" before the API ever starts. Expansion happens here, the way the server does it, and applies to a `--url`
 * value too, so both routes resolve the same references.
 */
export const ownerConnectionUrl = (
  argv: readonly string[] = process.argv,
  source: NodeJS.ProcessEnv = process.env,
): string => {
  const urlFlag = argv.indexOf('--url');
  const url = urlFlag > -1 ? argv[urlFlag + 1] : source.DATABASE_MIGRATION_URL;
  if (!url) throw new Error('DATABASE_MIGRATION_URL (or --url) is required — the roles are created as the database owner');
  // One URL reaches Prisma, so one expansion on that URL covers both routes: the `.env.example` template and a `--url` value
  // written the same way. Expanding the variables in place first (what the server does for its three connections) would be a
  // second pass over the same string and change nothing here.
  return expandReferences(url, source);
};

export const main = async () => {
  const ownerUrl = ownerConnectionUrl();
  const passwords = {
    app: process.env.DB_APP_PASSWORD,
    bypass: process.env.DB_BYPASS_PASSWORD,
    store: process.env.DB_STORE_PASSWORD,
    // 079 (#279): the queue's own role. Absent here, the role is created without a password and the API's `DATABASE_QUEUE_URL` cannot log in - the queue
    // refuses to start, which is the intended failure, but only because this line ran.
    queue: process.env.DB_QUEUE_PASSWORD,
  };
  const production = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production';
  if (production && (!passwords.app || !passwords.bypass)) {
    throw new Error('DB_APP_PASSWORD and DB_BYPASS_PASSWORD are required in production');
  }
  await ensureRoles(ownerUrl, passwords);
  console.log(`Database roles clinic_app, clinic_bypass, ${STORE_ROLE} and ${QUEUE_ROLE} are in place.`);
};

export const runCli = (): void => {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
};

if (require.main === module) runCli();
