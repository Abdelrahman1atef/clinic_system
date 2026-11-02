-- Rolls back 20261102400000_rls_bypass_policies: drops every `rls_bypass` policy. Only safe while clinic_bypass still has the BYPASSRLS
-- attribute (a superuser-owned database that has not run db-roles since - db-roles drops it once the policies exist; give it back first:
--   ALTER ROLE clinic_bypass BYPASSRLS;). On a managed service without BYPASSRLS there is no rollback of this migration while the
-- application runs - restore from the pre-deploy backup instead.
-- Then: DELETE the migration's row from _prisma_migrations if it must run again.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'rls_bypass' LOOP
    EXECUTE format('DROP POLICY "rls_bypass" ON %I', t.tablename);
  END LOOP;
END
$$;
