-- Use JSON extraction for the generic trigger record so PostgreSQL never resolves NEW as a relation name in nested queries.
CREATE OR REPLACE FUNCTION accounting_payroll_tenant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  row_data jsonb;
  row_org uuid;
  row_provider uuid;
  row_actor uuid;
  row_branch uuid;
BEGIN
  row_data := to_jsonb(NEW);
  row_org := (row_data->>'organization_id')::uuid;
  IF row_data ? 'provider_id' THEN row_provider := (row_data->>'provider_id')::uuid; END IF;
  IF row_data ? 'actor_id' THEN row_actor := (row_data->>'actor_id')::uuid; END IF;
  IF row_data ? 'branch_id' THEN row_branch := (row_data->>'branch_id')::uuid; END IF;

  IF TG_TABLE_NAME = 'accounting_compensation_versions' AND NOT EXISTS
    (SELECT 1 FROM users u WHERE u.id = row_provider AND u.organization_id = row_org) THEN
    RAISE EXCEPTION 'Payroll provider belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_compensation_versions' AND NOT EXISTS
    (SELECT 1 FROM users u WHERE u.id = row_actor AND u.organization_id = row_org) THEN
    RAISE EXCEPTION 'Payroll actor belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_payroll_batches' AND NOT EXISTS
    (SELECT 1 FROM users u WHERE u.id = row_actor AND u.organization_id = row_org) THEN
    RAISE EXCEPTION 'Payroll actor belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_payroll_rows' AND NOT EXISTS
    (SELECT 1 FROM users u WHERE u.id = row_provider AND u.organization_id = row_org) THEN
    RAISE EXCEPTION 'Payroll provider belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_payroll_rows' AND NOT EXISTS
    (SELECT 1 FROM branches b WHERE b.id = row_branch AND b.organization_id = row_org) THEN
    RAISE EXCEPTION 'Payroll branch belongs to another organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
