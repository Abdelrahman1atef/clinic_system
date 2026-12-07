CREATE TYPE "AccountingCostAllocationStatus" AS ENUM ('draft', 'approved');
CREATE TYPE "AccountingCostDimension" AS ENUM ('branch', 'department', 'service', 'doctor');

CREATE TABLE accounting_cost_allocations (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  source_line_id uuid NOT NULL,
  source_effective_day date NOT NULL,
  period_start date NOT NULL,
  source_branch_id uuid NOT NULL,
  source_account_id uuid NOT NULL,
  source_amount_minor bigint NOT NULL CHECK (source_amount_minor > 0),
  reason varchar(500) NOT NULL CHECK (btrim(reason) <> ''),
  status "AccountingCostAllocationStatus" NOT NULL DEFAULT 'draft',
  prepared_by uuid NOT NULL,
  approved_by uuid,
  approved_at timestamptz,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, source_line_id),
  UNIQUE (organization_id, book_id, idempotency_key),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, source_line_id) REFERENCES accounting_journal_lines(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, source_account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, source_branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, period_start) REFERENCES accounting_periods(organization_id, book_id, start_day) ON DELETE RESTRICT,
  FOREIGN KEY (prepared_by) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK ((status='draft' AND approved_by IS NULL AND approved_at IS NULL)
    OR (status='approved' AND approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX accounting_cost_allocations_period_idx ON accounting_cost_allocations(organization_id,book_id,period_start,status);

CREATE TABLE accounting_cost_allocation_lines (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  allocation_id uuid NOT NULL,
  line_number integer NOT NULL CHECK (line_number > 0),
  dimension "AccountingCostDimension" NOT NULL,
  dimension_id uuid NOT NULL,
  dimension_name_en varchar(255) NOT NULL,
  dimension_name_ar varchar(255) NOT NULL,
  weight bigint NOT NULL CHECK (weight > 0),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  UNIQUE (organization_id, book_id, id),
  CONSTRAINT accounting_cost_allocation_parent_line_key UNIQUE (organization_id, book_id, allocation_id, line_number),
  CONSTRAINT accounting_cost_allocation_dimension_key UNIQUE (organization_id, book_id, allocation_id, dimension, dimension_id),
  FOREIGN KEY (organization_id, book_id, allocation_id) REFERENCES accounting_cost_allocations(organization_id, book_id, id) ON DELETE RESTRICT,
  CHECK (btrim(dimension_name_en) <> '' AND btrim(dimension_name_ar) <> '')
);
CREATE INDEX accounting_cost_allocation_lines_dimension_idx ON accounting_cost_allocation_lines(organization_id,book_id,dimension,dimension_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_cost_allocations','accounting_cost_allocation_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY accounting_cost_tenant ON %I USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', t);
    EXECUTE format('CREATE POLICY rls_bypass ON %I AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

CREATE FUNCTION accounting_cost_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_line accounting_journal_lines%ROWTYPE; effective_period date;
BEGIN
  IF TG_OP='DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Management cost allocation evidence is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    SELECT l.* INTO source_line FROM accounting_journal_lines l JOIN accounting_journals j
      ON j.organization_id=l.organization_id AND j.book_id=l.book_id AND j.id=l.journal_id
      JOIN accounting_accounts a ON a.organization_id=l.organization_id AND a.book_id=l.book_id AND a.id=l.account_id
      JOIN accounting_periods p ON p.organization_id=j.organization_id AND p.book_id=j.book_id AND p.id=j.period_id
      WHERE l.organization_id=NEW.organization_id AND l.book_id=NEW.book_id AND l.id=NEW.source_line_id
        AND l.account_id=NEW.source_account_id AND l.branch_id=NEW.source_branch_id AND a.type='expense'
        AND l.debit_minor-l.credit_minor=NEW.source_amount_minor AND NEW.source_amount_minor>0
        AND j.effective_day=NEW.source_effective_day AND p.start_day=NEW.period_start AND p.status<>'published';
    IF NOT FOUND THEN RAISE EXCEPTION 'Allocation must reference a posted expense in an open period' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id=NEW.prepared_by AND organization_id=NEW.organization_id) THEN
      RAISE EXCEPTION 'Cost allocation preparer belongs to another organization' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status<>'draft' OR NEW.status<>'approved' OR
    (to_jsonb(OLD)-ARRAY['status','approved_by','approved_at']) IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['status','approved_by','approved_at']) OR
    NEW.approved_by IS NULL OR NEW.approved_by=OLD.prepared_by OR NEW.approved_at IS NULL OR
    NOT EXISTS (SELECT 1 FROM users WHERE id=NEW.approved_by AND organization_id=NEW.organization_id) OR
    NOT EXISTS (SELECT 1 FROM accounting_periods WHERE organization_id=NEW.organization_id AND book_id=NEW.book_id
      AND start_day=NEW.period_start AND status IN ('open','in_review')) OR
    COALESCE((SELECT sum(amount_minor) FROM accounting_cost_allocation_lines WHERE organization_id=NEW.organization_id
      AND book_id=NEW.book_id AND allocation_id=NEW.id),0)<>NEW.source_amount_minor OR
    (SELECT count(DISTINCT dimension) FROM accounting_cost_allocation_lines WHERE organization_id=NEW.organization_id
      AND book_id=NEW.book_id AND allocation_id=NEW.id)<>1 OR
    NOT EXISTS (SELECT 1 FROM accounting_cost_allocation_lines WHERE organization_id=NEW.organization_id AND book_id=NEW.book_id AND allocation_id=NEW.id) THEN
    RAISE EXCEPTION 'Cost allocation must conserve the source and receive independent one-time approval in an open period' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_cost_allocation_guard BEFORE INSERT OR UPDATE OR DELETE ON accounting_cost_allocations
  FOR EACH ROW EXECUTE FUNCTION accounting_cost_allocation_guard();

CREATE FUNCTION accounting_cost_allocation_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE alloc accounting_cost_allocations%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Cost allocation line is immutable' USING ERRCODE='23514'; END IF;
  SELECT * INTO alloc FROM accounting_cost_allocations WHERE organization_id=NEW.organization_id AND book_id=NEW.book_id AND id=NEW.allocation_id;
  IF NOT FOUND OR alloc.status<>'draft' THEN RAISE EXCEPTION 'Cost allocation lines can only be added to drafts' USING ERRCODE='23514'; END IF;
  IF (NEW.dimension='branch' AND NOT EXISTS (SELECT 1 FROM branches WHERE organization_id=NEW.organization_id AND id=NEW.dimension_id)) OR
     (NEW.dimension='department' AND NOT EXISTS (SELECT 1 FROM service_categories WHERE organization_id=NEW.organization_id AND id=NEW.dimension_id)) OR
     (NEW.dimension='service' AND NOT EXISTS (SELECT 1 FROM services WHERE organization_id=NEW.organization_id AND id=NEW.dimension_id)) OR
     (NEW.dimension='doctor' AND NOT EXISTS (SELECT 1 FROM users WHERE organization_id=NEW.organization_id AND id=NEW.dimension_id)) THEN
    RAISE EXCEPTION 'Cost allocation dimension is outside the organization or inactive' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_cost_allocation_line_guard BEFORE INSERT OR UPDATE OR DELETE ON accounting_cost_allocation_lines
  FOR EACH ROW EXECUTE FUNCTION accounting_cost_allocation_line_guard();
