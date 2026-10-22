-- 028 (research R1): the two application roles of row-level security. Idempotent; run as the database owner
-- (DATABASE_MIGRATION_URL) before `prisma migrate deploy`:
--   psql "$DATABASE_MIGRATION_URL" -v app_password="'...'" -v bypass_password="'...'" -f prisma/roles.sql
-- clinic_app    — the API: no superuser, no BYPASSRLS, owns nothing, so every policy applies to it.
-- clinic_bypass — the audited cross-organisation client (platform console, jobs, sign-in look-ups).
-- Policies reference no role; tables created by later migrations are granted through default privileges.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') THEN
    CREATE ROLE clinic_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE clinic_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_bypass') THEN
    CREATE ROLE clinic_bypass LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE clinic_bypass LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

-- Passwords come from psql variables (-v app_password="'secret'"); skipped when not given so a re-run keeps them.
\if :{?app_password}
ALTER ROLE clinic_app PASSWORD :app_password;
\endif
\if :{?bypass_password}
ALTER ROLE clinic_bypass PASSWORD :bypass_password;
\endif

GRANT USAGE ON SCHEMA public TO clinic_app, clinic_bypass;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app, clinic_bypass;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app, clinic_bypass;

ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clinic_app, clinic_bypass;
ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO clinic_app, clinic_bypass;

-- 035 (research R13): a person's sign-in (password hash, factor) is never readable by the application role.
DO $$ BEGIN IF to_regclass('public.identities') IS NOT NULL THEN REVOKE ALL ON TABLE public.identities FROM clinic_app; END IF; END $$;
