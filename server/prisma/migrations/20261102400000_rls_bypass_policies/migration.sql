-- D3 P1 (managed PostgreSQL without a superuser or BYPASSRLS): the cross-organisation roles stop depending on the BYPASSRLS attribute.
-- A NOLOGIN group role `clinic_rls_bypass` gets one PERMISSIVE policy beside `tenant_isolation` on every table under row-level security;
-- `clinic_bypass` and the migration owner are members (db-roles grants it), `clinic_app` never is. Permissive policies combine with
-- OR: members see every row, everyone else is still held to `tenant_isolation`. It works under FORCE ROW LEVEL SECURITY on any
-- managed service. Policies are schema: a later migration that adds a tenant table adds its `rls_bypass` policy next to
-- `tenant_isolation` (tests/architecture/rls-bypass-migrations.test.ts fails when one forgets).
-- rollback-safe: additive policies; prisma/rollback/20261102400000_rls_bypass_policies.sql drops them (the roles keep working while BYPASSRLS stays on clinic_bypass)

-- The group role (db-roles creates it first; this makes a bare `prisma migrate deploy` work too) and the owner's membership: the data
-- steps of migrations read every clinic's rows, and FORCE ROW LEVEL SECURITY applies to the table owner as well.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_rls_bypass') THEN
    CREATE ROLE clinic_rls_bypass NOLOGIN;
  END IF;
  IF NOT pg_has_role(current_user, 'clinic_rls_bypass', 'MEMBER') THEN
    EXECUTE format('GRANT clinic_rls_bypass TO %I', current_user);
  END IF;
END
$$;

DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass')
  LOOP
    EXECUTE format('CREATE POLICY "rls_bypass" ON %I AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true)', t.relname);
  END LOOP;
END
$$;
