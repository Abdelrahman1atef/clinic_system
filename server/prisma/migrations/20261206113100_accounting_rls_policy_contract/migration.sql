-- Normalize the accounting module's tenant policies to the reviewed RLS contract and add the audited bypass role policy.
-- The previous accounting_*_tenant policies used the same tenant predicate, but bypass clients could not use the new tables.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'accounting_accounts',
    'accounting_books',
    'accounting_journal_lines',
    'accounting_journals',
    'accounting_periods',
    'accounting_source_events'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name || '_tenant', table_name);
    EXECUTE format('DROP POLICY IF EXISTS accounting_tenant ON %I', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO PUBLIC USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)',
      table_name
    );
    EXECUTE format('DROP POLICY IF EXISTS rls_bypass ON %I', table_name);
    EXECUTE format('CREATE POLICY rls_bypass ON %I AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true)', table_name);
  END LOOP;
END
$$;
