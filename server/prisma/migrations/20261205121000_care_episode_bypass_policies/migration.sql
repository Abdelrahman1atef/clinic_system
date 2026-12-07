-- Keep clinic_bypass's reviewed tenant-RLS access explicit for the new responsibility tables.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['care_episodes', 'care_episode_transfer_offers', 'care_episode_assignment_history'] LOOP
    EXECUTE format('CREATE POLICY rls_bypass ON %I AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true)', table_name);
  END LOOP;
END;
$$;
