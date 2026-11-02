import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';

/**
 * 028 (research R1): creates / refreshes the two application roles of row-level security through the owner
 * connection — the same statements as prisma/roles.sql, for environments without `psql` (development, the test
 * global setup, the deploy `migrate` job via dist/cli/db-roles.js). `npm run db:roles [-- --url <owner-url>]`; passwords from DB_APP_PASSWORD / DB_BYPASS_PASSWORD.
 */
export interface RolePasswords {
  app?: string;
  bypass?: string;
}

const literal = (value: string): string => `'${value.replace(/'/g, "''")}'`;

const ROLE_ATTRIBUTES = {
  clinic_app: 'LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
  clinic_bypass: 'LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE',
} as const;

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

export const roleStatements = (passwords: RolePasswords): string[] => {
  const statements: string[] = [];
  for (const [role, attributes] of Object.entries(ROLE_ATTRIBUTES)) {
    statements.push(
      `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} ${attributes}; ELSE ALTER ROLE ${role} ${attributes}; END IF; END $$`,
    );
  }
  if (passwords.app) statements.push(`ALTER ROLE clinic_app PASSWORD ${literal(passwords.app)}`);
  if (passwords.bypass) statements.push(`ALTER ROLE clinic_bypass PASSWORD ${literal(passwords.bypass)}`);
  statements.push(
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
  );
  return statements;
};

/** Runs the role statements as the owner behind `ownerUrl`. Safe to repeat. */
export const ensureRoles = async (ownerUrl: string, passwords: RolePasswords): Promise<void> => {
  const owner = new PrismaClient({ datasourceUrl: ownerUrl });
  try {
    for (const statement of roleStatements(passwords)) {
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
