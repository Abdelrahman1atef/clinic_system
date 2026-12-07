CREATE TYPE "AccountingPayrollComponent" AS ENUM ('fixed', 'percentage');
CREATE TYPE "AccountingPayrollBasis" AS ENUM ('net_earned', 'allocated_collections');

CREATE TABLE accounting_compensation_versions (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, book_id uuid NOT NULL, provider_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0), effective_from date NOT NULL, effective_to date,
  component "AccountingPayrollComponent" NOT NULL, fixed_minor bigint, rate_basis_points integer,
  basis "AccountingPayrollBasis", actor_id uuid NOT NULL, reason text NOT NULL CHECK (btrim(reason) <> ''), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id), UNIQUE (organization_id, book_id, provider_id, version),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK ((component = 'fixed' AND fixed_minor >= 0 AND rate_basis_points IS NULL AND basis IS NULL)
    OR (component = 'percentage' AND fixed_minor IS NULL AND rate_basis_points BETWEEN 1 AND 10000 AND basis IS NOT NULL)),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX accounting_compensation_effective_idx ON accounting_compensation_versions(organization_id, book_id, provider_id, effective_from);

CREATE TABLE accounting_payroll_batches (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, book_id uuid NOT NULL, batch_key varchar(128) NOT NULL,
  period_start date NOT NULL, actor_id uuid NOT NULL, request_hash varchar(64) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id), UNIQUE (organization_id, book_id, batch_key),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE TABLE accounting_payroll_rows (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, book_id uuid NOT NULL, batch_id uuid NOT NULL, provider_id uuid NOT NULL, branch_id uuid NOT NULL,
  component_key varchar(128) NOT NULL, amount_minor bigint NOT NULL CHECK (amount_minor >= 0), outcome varchar(32) NOT NULL,
  event_id uuid, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, provider_id, component_key),
  FOREIGN KEY (organization_id, book_id, batch_id) REFERENCES accounting_payroll_batches(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, event_id) REFERENCES accounting_source_events(organization_id, book_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounting_payroll_rows_batch_outcome_idx ON accounting_payroll_rows(organization_id, book_id, batch_id, outcome);

CREATE FUNCTION accounting_payroll_tenant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'accounting_compensation_versions' AND NOT EXISTS
    (SELECT 1 FROM users WHERE id = NEW.provider_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Payroll provider belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_compensation_versions' AND NOT EXISTS
    (SELECT 1 FROM users WHERE id = NEW.actor_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Payroll actor belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_payroll_batches' AND NOT EXISTS
    (SELECT 1 FROM users WHERE id = NEW.actor_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Payroll actor belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_payroll_rows' AND NOT EXISTS
    (SELECT 1 FROM users WHERE id = NEW.provider_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Payroll provider belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'accounting_payroll_rows' AND NOT EXISTS
    (SELECT 1 FROM branches WHERE id = NEW.branch_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Payroll branch belongs to another organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_compensation_tenant_guard BEFORE INSERT ON accounting_compensation_versions FOR EACH ROW EXECUTE FUNCTION accounting_payroll_tenant_guard();
CREATE TRIGGER accounting_payroll_batch_tenant_guard BEFORE INSERT ON accounting_payroll_batches FOR EACH ROW EXECUTE FUNCTION accounting_payroll_tenant_guard();
CREATE TRIGGER accounting_payroll_row_tenant_guard BEFORE INSERT ON accounting_payroll_rows FOR EACH ROW EXECUTE FUNCTION accounting_payroll_tenant_guard();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_compensation_versions','accounting_payroll_batches','accounting_payroll_rows'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY accounting_payroll_tenant ON %I USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
CREATE FUNCTION accounting_payroll_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Payroll batches, compensation versions and imported outcomes are immutable' USING ERRCODE = '23514'; END $$;
CREATE TRIGGER accounting_compensation_immutable BEFORE UPDATE OR DELETE ON accounting_compensation_versions FOR EACH ROW EXECUTE FUNCTION accounting_payroll_immutable();
CREATE TRIGGER accounting_payroll_batch_immutable BEFORE UPDATE OR DELETE ON accounting_payroll_batches FOR EACH ROW EXECUTE FUNCTION accounting_payroll_immutable();
CREATE TRIGGER accounting_payroll_row_immutable BEFORE UPDATE OR DELETE ON accounting_payroll_rows FOR EACH ROW EXECUTE FUNCTION accounting_payroll_immutable();
