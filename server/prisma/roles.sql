-- 028 (research R1): the two application roles of row-level security. Idempotent; run as the database owner
-- (DATABASE_MIGRATION_URL) before `prisma migrate deploy`:
--   psql "$DATABASE_MIGRATION_URL" -v app_password="'...'" -v bypass_password="'...'" -f prisma/roles.sql
-- clinic_app    — the API: no superuser, no BYPASSRLS, owns nothing, so every policy applies to it.
-- clinic_bypass — the audited cross-organisation client (platform console, jobs, sign-in look-ups).
-- D3 P1: clinic_bypass and the owner bypass the tenant policies through MEMBERSHIP of the NOLOGIN group role clinic_rls_bypass (one permissive
-- `rls_bypass` policy per table, created by the migrations) - not through the BYPASSRLS attribute,
-- which managed PostgreSQL does not hand out. SUPERUSER / BYPASSRLS are named only when this connection is a superuser (a non-superuser may not).
-- Tables created by later migrations are granted through default privileges. Keep in step with src/cli/db-roles.ts (tests/config/db-roles.test.ts).

SELECT rolsuper AS su FROM pg_roles WHERE rolname = current_user \gset

-- The group role first: every policy below names it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_rls_bypass') THEN
    CREATE ROLE clinic_rls_bypass NOLOGIN;
  END IF;
END
$$;
\if :su
ALTER ROLE clinic_rls_bypass NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\endif

-- BYPASSRLS goes only once there is at least one table under row-level security and every one carries its `rls_bypass` policy (created by the
-- migrations, never by this file); an empty database - a restore target - proves nothing, and roles are cluster-wide.
SELECT (
  EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity)
  AND NOT EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass')
  )
) AS ready \gset

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') THEN
    CREATE ROLE clinic_app LOGIN NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE clinic_app LOGIN NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_bypass') THEN
    CREATE ROLE clinic_bypass LOGIN NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE clinic_bypass LOGIN NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
-- A superuser also names the attributes (a non-superuser may not): the application role never bypasses; the audited role keeps
-- BYPASSRLS until the policies exist, then drops it.
\if :su
ALTER ROLE clinic_app NOSUPERUSER NOBYPASSRLS;
\if :ready
ALTER ROLE clinic_bypass NOSUPERUSER NOBYPASSRLS;
\else
ALTER ROLE clinic_bypass NOSUPERUSER BYPASSRLS;
\endif
\endif

-- Who bypasses the tenant policies: the audited client and this (owner) connection; never the application role.
-- 068: PostgreSQL16 CREATEROLE grants ADMIN with INHERIT FALSE. Repair existing memberships as well as new ones.
DO $$ BEGIN
  IF current_setting('server_version_num')::int >= 160000 THEN
    EXECUTE 'GRANT clinic_rls_bypass TO clinic_bypass WITH INHERIT TRUE';
    EXECUTE format('GRANT clinic_rls_bypass TO %I WITH INHERIT TRUE', current_user);
  ELSE
    GRANT clinic_rls_bypass TO clinic_bypass;
    EXECUTE format('GRANT clinic_rls_bypass TO %I', current_user);
  END IF;
END $$;
REVOKE clinic_rls_bypass FROM clinic_app;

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

-- B4 (audit SEC-07 / C1-02, C2-18): platform-only tables - no privilege for the application role (the platform modules use the bypass role).
DO $$ BEGIN IF to_regclass('public.platform_admins') IS NOT NULL THEN REVOKE ALL ON TABLE public.platform_admins FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.platform_passkeys') IS NOT NULL THEN REVOKE ALL ON TABLE public.platform_passkeys FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.platform_settings') IS NOT NULL THEN REVOKE ALL ON TABLE public.platform_settings FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.platform_audit_logs') IS NOT NULL THEN REVOKE ALL ON TABLE public.platform_audit_logs FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.leads') IS NOT NULL THEN REVOKE ALL ON TABLE public.leads FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.lead_events') IS NOT NULL THEN REVOKE ALL ON TABLE public.lead_events FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.demo_requests') IS NOT NULL THEN REVOKE ALL ON TABLE public.demo_requests FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.specialty_requests') IS NOT NULL THEN REVOKE ALL ON TABLE public.specialty_requests FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.gateway_events') IS NOT NULL THEN REVOKE ALL ON TABLE public.gateway_events FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.restore_drills') IS NOT NULL THEN REVOKE ALL ON TABLE public.restore_drills FROM clinic_app; END IF; END $$;

-- 063 hardening: a signed e-invoice document is a tax record - the application role never deletes one (the clinic's own deletion uses the bypass role).
DO $$ BEGIN IF to_regclass('public.einvoice_documents') IS NOT NULL THEN REVOKE DELETE ON TABLE public.einvoice_documents FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public._prisma_migrations') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public._prisma_migrations FROM clinic_app; END IF; END $$;
-- B4: the permission catalogue is global - the application role reads it; only the boot sync (the bypass role) writes it.
DO $$ BEGIN IF to_regclass('public.permissions') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.permissions FROM clinic_app; END IF; END $$;
-- Spec §17 rule 1: the audit trail is append-only for the application role (the immutability trigger refuses UPDATE / DELETE too; keep in step with src/cli/db-roles.ts).
DO $$ BEGIN IF to_regclass('public.audit_logs') IS NOT NULL THEN REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM clinic_app; END IF; END $$;
-- The same for the audited cross-organisation role, on the clinic's and the operator's audit trails (both have immutability triggers; SELECT and INSERT stay).
DO $$ BEGIN IF to_regclass('public.audit_logs') IS NOT NULL THEN REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM clinic_bypass; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.platform_audit_logs') IS NOT NULL THEN REVOKE UPDATE, DELETE ON TABLE public.platform_audit_logs FROM clinic_bypass; END IF; END $$;

-- 079 T039-01: the row that says whether the installation is frozen. Both application roles read it and neither may write it - an application
-- that can lift its own freeze has no freeze. The CLIs that write it run on the owner connection. (#215)
DO $$ BEGIN IF to_regclass('public.installation_states') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.installation_states FROM clinic_app, clinic_bypass; END IF; END $$;
-- T132 (079 WP-04): the transfer record and the certificate that is current. A host the record demotes runs as an application role, so a row it can
-- reach is not evidence; the promotion writes them on the owner connection, and the record's own rule refuses the demoted thumbprint as well.
DO $$ BEGIN IF to_regclass('public.installation_transfers') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.installation_transfers FROM clinic_app, clinic_bypass; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.installation_certificates') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.installation_certificates FROM clinic_app, clinic_bypass; END IF; END $$;
-- 079 T071-02: what a backup run did. The application role reads it and never writes it; the backup container appends through the bypass role,
-- which loses UPDATE, DELETE and TRUNCATE. (#226)
DO $$ BEGIN IF to_regclass('public.backup_runs') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.backup_runs FROM clinic_app; END IF; END $$;
DO $$ BEGIN IF to_regclass('public.backup_runs') IS NOT NULL THEN REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.backup_runs FROM clinic_bypass; END IF; END $$;
-- 079 T038-02: the custody record for the backup key. Read by the clinic's screen, written only by the custody CLI on the owner connection.
DO $$ BEGIN IF to_regclass('public.backup_key_custody_records') IS NOT NULL THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.backup_key_custody_records FROM clinic_app, clinic_bypass; END IF; END $$;
