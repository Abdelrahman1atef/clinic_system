-- 028 EMERGENCY ONLY (platform-owner decision, docs/operations/incident-response.md): switches row-level security off on
-- every table that has a policy, so the application keeps working while a policy defect is fixed. While it is off
-- the database no longer keeps clinics apart — only the application code does. Run as the database owner:
--   psql "$DATABASE_MIGRATION_URL" -f deploy/scripts/rls-off.sql
-- Turn it back on with deploy/scripts/rls-on.sql.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT DISTINCT schemaname, tablename FROM pg_policies WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE %I.%I NO FORCE ROW LEVEL SECURITY', t.schemaname, t.tablename);
    EXECUTE format('ALTER TABLE %I.%I DISABLE ROW LEVEL SECURITY', t.schemaname, t.tablename);
    RAISE NOTICE 'row-level security disabled on %.%', t.schemaname, t.tablename;
  END LOOP;
END
$$;
