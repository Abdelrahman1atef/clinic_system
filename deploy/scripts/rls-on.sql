-- 028: the counterpart of rls-off.sql — enables and forces row-level security again on every table that has a policy
-- (the policies themselves are never dropped by rls-off.sql). Run as the database owner:
--   psql "$DATABASE_MIGRATION_URL" -f deploy/scripts/rls-on.sql
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT DISTINCT schemaname, tablename FROM pg_policies WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.schemaname, t.tablename);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', t.schemaname, t.tablename);
  END LOOP;
END
$$;
