-- Resolve trigger records after entering the PL/pgSQL body; referencing NEW/OLD in DECLARE initializers is parsed as SQL columns.
CREATE OR REPLACE FUNCTION accounting_check_plan_allocation_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocation UUID; expected_count INTEGER; actual_count INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'treatment_plan_allocations' THEN
    allocation := NEW.id;
  ELSE
    allocation := NEW.allocation_id;
  END IF;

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

CREATE OR REPLACE FUNCTION accounting_check_plan_allocation_sum() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target UUID; allocation_total BIGINT; agreement_total NUMERIC; digits INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'treatment_plan_allocations' THEN
    target := NEW.id;
  ELSE
    target := NEW.allocation_id;
  END IF;

  SELECT COALESCE(SUM(l.amount_minor), 0) INTO allocation_total FROM treatment_plan_allocation_lines l WHERE l.allocation_id = target;
  SELECT round(a.agreed_total * power(10, b.minor_digits)), b.minor_digits INTO agreement_total, digits
  FROM treatment_plan_allocations x JOIN plan_agreements a ON a.id = x.agreement_id JOIN accounting_books b ON b.id = x.book_id WHERE x.id = target;
  IF allocation_total <> agreement_total THEN RAISE EXCEPTION 'Treatment plan allocation does not equal agreed total' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
