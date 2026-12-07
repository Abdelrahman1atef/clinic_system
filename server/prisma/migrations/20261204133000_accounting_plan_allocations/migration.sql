CREATE TABLE treatment_plan_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  book_id UUID NOT NULL,
  treatment_plan_id UUID NOT NULL,
  agreement_id UUID NOT NULL,
  version SMALLINT NOT NULL CHECK (version > 0),
  progress_percent DECIMAL(5,2) NOT NULL DEFAULT 100 CHECK (progress_percent > 0 AND progress_percent <= 100),
  status VARCHAR(16) NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'superseded')),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  prepared_by UUID,
  approved_by UUID,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  predecessor_id UUID,
  CONSTRAINT treatment_plan_allocation_book_fkey FOREIGN KEY (organization_id, book_id)
    REFERENCES accounting_books (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT treatment_plan_allocation_plan_fkey FOREIGN KEY (treatment_plan_id)
    REFERENCES treatment_plans (id) ON DELETE RESTRICT,
  CONSTRAINT treatment_plan_allocation_agreement_fkey FOREIGN KEY (agreement_id)
    REFERENCES plan_agreements (id) ON DELETE RESTRICT,
  CONSTRAINT treatment_plan_allocation_preparer_fkey FOREIGN KEY (prepared_by)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT treatment_plan_allocation_approver_fkey FOREIGN KEY (approved_by)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT treatment_plan_allocation_predecessor_fkey FOREIGN KEY (predecessor_id)
    REFERENCES treatment_plan_allocations (id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX treatment_plan_allocation_org_book_id_key ON treatment_plan_allocations (organization_id, book_id, id);
CREATE UNIQUE INDEX treatment_plan_allocation_version_key ON treatment_plan_allocations (treatment_plan_id, version);
CREATE INDEX treatment_plan_allocation_lookup_idx ON treatment_plan_allocations (organization_id, book_id, treatment_plan_id, status);

CREATE TABLE treatment_plan_allocation_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  book_id UUID NOT NULL,
  allocation_id UUID NOT NULL,
  planned_procedure_id UUID NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  CONSTRAINT treatment_plan_allocation_line_allocation_fkey FOREIGN KEY (organization_id, book_id, allocation_id)
    REFERENCES treatment_plan_allocations (organization_id, book_id, id) ON DELETE RESTRICT,
  CONSTRAINT treatment_plan_allocation_line_procedure_fkey FOREIGN KEY (planned_procedure_id)
    REFERENCES planned_procedures (id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX treatment_plan_allocation_line_key ON treatment_plan_allocation_lines (organization_id, book_id, allocation_id, planned_procedure_id);

CREATE FUNCTION accounting_check_plan_allocation_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocation UUID := CASE WHEN TG_TABLE_NAME = 'treatment_plan_allocations' THEN COALESCE(NEW.id, OLD.id) ELSE COALESCE(NEW.allocation_id, OLD.allocation_id) END; expected_count INTEGER; actual_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO expected_count FROM treatment_plan_allocations a
  JOIN treatment_phases ph ON ph.treatment_plan_id = a.treatment_plan_id AND ph.deleted_at IS NULL
  JOIN planned_procedures pp ON pp.treatment_phase_id = ph.id AND pp.deleted_at IS NULL
  WHERE a.id = allocation AND (pp.status <> 'cancelled' OR EXISTS (
    SELECT 1 FROM treatment_plan_allocation_lines old_line WHERE old_line.allocation_id = allocation AND old_line.planned_procedure_id = pp.id
  ));
  SELECT COUNT(*) INTO actual_count FROM treatment_plan_allocation_lines WHERE allocation_id = allocation;
  IF expected_count <> actual_count THEN RAISE EXCEPTION 'Treatment plan allocation has missing deliverables' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER treatment_plan_allocation_total_guard AFTER INSERT ON treatment_plan_allocation_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_check_plan_allocation_total();
CREATE CONSTRAINT TRIGGER treatment_plan_allocation_total_header_guard AFTER INSERT ON treatment_plan_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_check_plan_allocation_total();

CREATE FUNCTION accounting_check_plan_allocation_sum() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target UUID := CASE WHEN TG_TABLE_NAME = 'treatment_plan_allocations' THEN COALESCE(NEW.id, OLD.id) ELSE COALESCE(NEW.allocation_id, OLD.allocation_id) END; allocation_total BIGINT; agreement_total NUMERIC; digits INTEGER;
BEGIN
  SELECT COALESCE(SUM(l.amount_minor), 0) INTO allocation_total FROM treatment_plan_allocation_lines l WHERE l.allocation_id = target;
  SELECT round(a.agreed_total * power(10, b.minor_digits)), b.minor_digits INTO agreement_total, digits
  FROM treatment_plan_allocations x JOIN plan_agreements a ON a.id = x.agreement_id JOIN accounting_books b ON b.id = x.book_id WHERE x.id = target;
  IF allocation_total <> agreement_total THEN RAISE EXCEPTION 'Treatment plan allocation does not equal agreed total' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER treatment_plan_allocation_sum_guard AFTER INSERT ON treatment_plan_allocation_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_check_plan_allocation_sum();
CREATE CONSTRAINT TRIGGER treatment_plan_allocation_sum_header_guard AFTER INSERT ON treatment_plan_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_check_plan_allocation_sum();

ALTER TABLE treatment_plan_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE treatment_plan_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY treatment_plan_allocation_tenant ON treatment_plan_allocations
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON treatment_plan_allocations AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE treatment_plan_allocation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE treatment_plan_allocation_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY treatment_plan_allocation_line_tenant ON treatment_plan_allocation_lines
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON treatment_plan_allocation_lines AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

CREATE FUNCTION accounting_refuse_plan_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Treatment plan accounting allocations are immutable' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER treatment_plan_allocation_immutable BEFORE UPDATE OR DELETE ON treatment_plan_allocations
  FOR EACH ROW EXECUTE FUNCTION accounting_refuse_plan_allocation_change();
CREATE TRIGGER treatment_plan_allocation_line_immutable BEFORE UPDATE OR DELETE ON treatment_plan_allocation_lines
  FOR EACH ROW EXECUTE FUNCTION accounting_refuse_plan_allocation_change();

CREATE FUNCTION accounting_guard_plan_allocation_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_approver UUID;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM treatment_plans p
    JOIN plan_agreements a ON a.treatment_plan_id = p.id AND a.organization_id = p.organization_id
    JOIN accounting_books b ON b.organization_id = p.organization_id
    WHERE p.id = NEW.treatment_plan_id AND p.organization_id = NEW.organization_id
      AND a.id = NEW.agreement_id AND a.pricing_mode = 'fixed_plan'
      AND b.id = NEW.book_id AND b.activated_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'Invalid treatment plan allocation parent' USING ERRCODE = '23514'; END IF;
  SELECT prior.approved_by INTO prior_approver FROM treatment_plan_allocations prior
    WHERE prior.treatment_plan_id = NEW.treatment_plan_id ORDER BY prior.version DESC LIMIT 1;
  IF EXISTS (SELECT 1 FROM accounting_source_events e WHERE e.organization_id = NEW.organization_id AND e.book_id = NEW.book_id
    AND e.source_kind = 'procedure' AND e.status = 'posted' AND e.payload->>'treatment_plan_id' = NEW.treatment_plan_id::text)
    AND prior_approver = NEW.approved_by
  THEN RAISE EXCEPTION 'Allocation approval requires a different actor after posting' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER treatment_plan_allocation_parent_guard BEFORE INSERT ON treatment_plan_allocations
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_plan_allocation_parent();

CREATE FUNCTION accounting_guard_plan_allocation_line_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM treatment_plan_allocations a
    JOIN planned_procedures pp ON pp.id = NEW.planned_procedure_id
    JOIN treatment_phases ph ON ph.id = pp.treatment_phase_id AND ph.treatment_plan_id = a.treatment_plan_id
    WHERE a.id = NEW.allocation_id AND a.organization_id = NEW.organization_id AND a.book_id = NEW.book_id
  ) THEN RAISE EXCEPTION 'Invalid treatment plan allocation line parent' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM treatment_plan_allocation_lines prior WHERE prior.allocation_id = NEW.allocation_id
    AND prior.planned_procedure_id = NEW.planned_procedure_id) THEN
    RAISE EXCEPTION 'Duplicate treatment plan allocation line' USING ERRCODE = '23505';
  END IF;
  IF (SELECT p.status FROM planned_procedures p WHERE p.id = NEW.planned_procedure_id) = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled deliverable cannot receive an allocation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER treatment_plan_allocation_line_parent_guard BEFORE INSERT ON treatment_plan_allocation_lines
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_plan_allocation_line_parent();

CREATE FUNCTION accounting_guard_plan_allocation_line_sum() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE line_sum BIGINT; phase_sum BIGINT; expected_sum NUMERIC; digits INTEGER; phase UUID;
BEGIN
  SELECT pp.treatment_phase_id INTO phase FROM planned_procedures pp WHERE pp.id = NEW.planned_procedure_id;
  SELECT COALESCE(SUM(l.amount_minor), 0) INTO line_sum FROM treatment_plan_allocation_lines l WHERE l.allocation_id = NEW.allocation_id;
  SELECT round((e.value->>'amount')::numeric * power(10, b.minor_digits)), b.minor_digits INTO expected_sum, digits
  FROM treatment_plan_allocations a JOIN plan_agreements pa ON pa.id = a.agreement_id
  JOIN accounting_books b ON b.id = a.book_id, jsonb_array_elements(pa.phase_amounts) e
  JOIN treatment_phases tp ON tp.id::text = e.value->>'phase_id'
  WHERE a.id = NEW.allocation_id AND tp.treatment_plan_id = a.treatment_plan_id AND tp.id = phase;
  IF expected_sum IS NOT NULL THEN
    SELECT COALESCE(SUM(l.amount_minor), 0) INTO phase_sum FROM treatment_plan_allocation_lines l
    JOIN planned_procedures pp ON pp.id = l.planned_procedure_id WHERE l.allocation_id = NEW.allocation_id AND pp.treatment_phase_id = phase;
    IF phase_sum > expected_sum THEN RAISE EXCEPTION 'Treatment plan phase allocation exceeds agreement' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER treatment_plan_allocation_phase_sum_guard AFTER INSERT ON treatment_plan_allocation_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_guard_plan_allocation_line_sum();
