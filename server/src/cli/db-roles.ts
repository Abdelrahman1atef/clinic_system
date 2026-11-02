import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';

/**
 * 028 (research R1): creates / refreshes the application roles of row-level security through the owner
 * connection — the same statements as prisma/roles.sql, for environments without `psql` (development, the test
 * global setup, the deploy `migrate` job via dist/cli/db-roles.js). `npm run db:roles [-- --url <owner-url>]`; passwords from DB_APP_PASSWORD / DB_BYPASS_PASSWORD.
 *
 * D3 P1 (managed PostgreSQL without a superuser or BYPASSRLS): the cross-organisation roles no longer depend on the `BYPASSRLS`
 * attribute, which managed services refuse to hand out. A NOLOGIN group role `clinic_rls_bypass` has one permissive policy on every
 * table under row-level security (`rls_bypass`, USING (true) WITH CHECK (true)); `clinic_bypass` and the migration owner are members,
 * `clinic_app` never is. Permissive policies combine with OR, so members see every row and everyone else stays held to
 * `tenant_isolation`. Attributes that only a superuser may name (SUPERUSER, BYPASSRLS) are named only when the owner connection is one.
 */
export interface RolePasswords {
  app?: string;
  bypass?: string;
}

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
export const roleAttributes = (context: RoleContext): Record<'clinic_app' | 'clinic_bypass' | typeof BYPASS_GROUP, string> => {
  if (!context.superuser) {
    return { clinic_app: 'LOGIN NOCREATEDB NOCREATEROLE', clinic_bypass: 'LOGIN NOCREATEDB NOCREATEROLE', [BYPASS_GROUP]: 'NOLOGIN NOCREATEDB NOCREATEROLE' };
  }
  return {
    clinic_app: 'LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
    clinic_bypass: `LOGIN NOSUPERUSER ${context.bypassPolicies ? 'NOBYPASSRLS' : 'BYPASSRLS'} NOCREATEDB NOCREATEROLE`,
    [BYPASS_GROUP]: 'NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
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

const ensureRole = (role: string, attributes: string): string =>
  `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} ${attributes}; ELSE ALTER ROLE ${role} ${attributes}; END IF; END $$`;

/** The group role that carries the bypass policies (created before any policy names it). */
export const groupRoleStatements = (context: RoleContext): string[] => [ensureRole(BYPASS_GROUP, roleAttributes(context)[BYPASS_GROUP])];

/**
 * One permissive `rls_bypass` policy on every table that has row-level security switched on and does not carry it yet. A table
 * created by a later migration is covered by the next run (the deploy `migrate` job runs this after `prisma migrate deploy`, and
 * `rls-check` fails when one is missing); a migration that also fills the new table with data under a non-superuser owner adds the
 * policy itself, next to `tenant_isolation` (docs/rules.md, migrations).
 */
export const bypassPolicyStatements = (): string[] => [
  `DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass')
  LOOP
    EXECUTE format('CREATE POLICY "rls_bypass" ON %I AS PERMISSIVE FOR ALL TO ${BYPASS_GROUP} USING (true) WITH CHECK (true)', t.relname);
  END LOOP;
END $$`,
];

export const roleStatements = (passwords: RolePasswords, context: RoleContext = { superuser: true, bypassPolicies: false }): string[] => {
  const attributes = roleAttributes(context);
  const statements: string[] = [...groupRoleStatements(context)];
  for (const role of ['clinic_app', 'clinic_bypass'] as const) statements.push(ensureRole(role, attributes[role]));
  if (passwords.app) statements.push(`ALTER ROLE clinic_app PASSWORD ${literal(passwords.app)}`);
  if (passwords.bypass) statements.push(`ALTER ROLE clinic_bypass PASSWORD ${literal(passwords.bypass)}`);
  statements.push(
    // D3 P1: who bypasses the tenant policies - the audited client and the migration owner (its data steps read every clinic's rows); never the application role.
    `GRANT ${BYPASS_GROUP} TO clinic_bypass`,
    `DO $$ BEGIN IF NOT pg_has_role(current_user, '${BYPASS_GROUP}', 'MEMBER') THEN EXECUTE format('GRANT ${BYPASS_GROUP} TO %I', current_user); END IF; END $$`,
    `REVOKE ${BYPASS_GROUP} FROM clinic_app`,
    'GRANT USAGE ON SCHEMA public TO clinic_app, clinic_bypass',
    'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app, clinic_bypass',
    'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app, clinic_bypass',
    'ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clinic_app, clinic_bypass',
    'ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO clinic_app, clinic_bypass',
    // 035 (research R13): a person's sign-in (password hash, factor) is never readable by the application role — taken
    // back after the blanket grant above, once the table exists.
    `DO $$ BEGIN IF to_regclass('public.identities') IS NOT NULL THEN REVOKE ALL ON TABLE public.identities FROM clinic_app; END IF; END $$`,
    ...PLATFORM_ONLY_TABLES.map((table) => `DO $$ BEGIN IF to_regclass('public.${table}') IS NOT NULL THEN REVOKE ALL ON TABLE public.${table} FROM clinic_app; END IF; END $$`),
    // The permission catalogue is global: the application role reads it, and only the boot sync (bypass role) writes it.
    `DO $$ BEGIN IF to_regclass('public.permissions') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.permissions FROM clinic_app; END IF; END $$`,
    // The migration ledger is read (the readiness and billing checks look a migration up) and never written by the application role.
    `DO $$ BEGIN IF to_regclass('public._prisma_migrations') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public._prisma_migrations FROM clinic_app; END IF; END $$`,
    ...bypassPolicyStatements(),
  );
  return statements;
};

/** True when every table under row-level security has its `rls_bypass` policy (and there is at least one). */
const READY_QUERY = `SELECT (
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'rls_bypass')
    AND NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
        AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass')
    )
  ) AS ready`;

type Owner = Pick<PrismaClient, '$executeRawUnsafe' | '$queryRawUnsafe'>;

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
    // First the group role and the policies it carries, so the readiness below sees them; BYPASSRLS goes only once they exist.
    await run(owner, [...groupRoleStatements({ superuser, bypassPolicies: false }), ...bypassPolicyStatements()]);
    const [state] = await owner.$queryRawUnsafe<{ ready: boolean }[]>(READY_QUERY);
    // DB_KEEP_BYPASSRLS=true leaves the attribute on clinic_bypass (a role is cluster-wide: development and test servers hold several databases,
    // not all migrated yet). Production has one database per cluster and takes the default.
    const dropAttribute = state?.ready === true && process.env.DB_KEEP_BYPASSRLS !== 'true';
    await run(owner, roleStatements(passwords, { superuser, bypassPolicies: dropAttribute }));
  } finally {
    await owner.$disconnect();
  }
};

export const main = async () => {
  const urlFlag = process.argv.indexOf('--url');
  const ownerUrl = urlFlag > -1 ? process.argv[urlFlag + 1] : process.env.DATABASE_MIGRATION_URL;
  if (!ownerUrl) throw new Error('DATABASE_MIGRATION_URL (or --url) is required — the roles are created as the database owner');
  const passwords = { app: process.env.DB_APP_PASSWORD, bypass: process.env.DB_BYPASS_PASSWORD };
  const production = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production';
  if (production && (!passwords.app || !passwords.bypass)) {
    throw new Error('DB_APP_PASSWORD and DB_BYPASS_PASSWORD are required in production');
  }
  await ensureRoles(ownerUrl, passwords);
  console.log('Database roles clinic_app and clinic_bypass are in place.');
};

export const runCli = (): void => {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
};

if (require.main === module) runCli();
