-- Feature 078 FR-09: keep physical cash handovers immutable and tie each one to its count slip.
CREATE OR REPLACE FUNCTION public.cash_custody_movement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original_row cash_custody_movements%ROWTYPE;
DECLARE count_row cash_counts%ROWTYPE;
BEGIN
  IF NEW.kind = 'handover_to_safe' THEN
    SELECT * INTO count_row FROM cash_counts WHERE id = NEW.cash_count_id AND organization_id = NEW.organization_id;
    IF NOT FOUND OR count_row.branch_id <> NEW.branch_id OR count_row.cashier_id <> NEW.cashier_id
      OR count_row.counted_by <> NEW.recorded_by OR count_row.handed_over_amount <> NEW.amount THEN
      RAISE EXCEPTION 'Cash handover must match its count slip' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.kind = 'correction' THEN
    SELECT * INTO original_row FROM cash_custody_movements
      WHERE id = NEW.reverses_id AND organization_id = NEW.organization_id FOR UPDATE;
    IF NOT FOUND OR original_row.kind NOT IN ('handover_to_safe', 'disbursement')
      OR original_row.branch_id <> NEW.branch_id OR original_row.cashier_id <> NEW.cashier_id
      OR original_row.amount <> NEW.amount OR original_row.recorded_by = NEW.recorded_by
      OR NEW.recorded_at < original_row.recorded_at THEN
      RAISE EXCEPTION 'Cash correction must exactly reverse an independently recorded movement' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_custody_movement_guard BEFORE INSERT ON cash_custody_movements
  FOR EACH ROW EXECUTE FUNCTION public.cash_custody_movement_guard();

CREATE OR REPLACE FUNCTION public.cash_custody_movement_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Cash custody movements are immutable; append a linked correction' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER cash_custody_movement_immutable BEFORE UPDATE OR DELETE ON cash_custody_movements
  FOR EACH ROW EXECUTE FUNCTION public.cash_custody_movement_immutable();
