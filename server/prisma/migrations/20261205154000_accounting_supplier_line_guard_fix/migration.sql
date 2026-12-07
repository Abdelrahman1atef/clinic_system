-- Avoid PL/pgSQL's column/variable ambiguity when validating supplier bill lines.
CREATE OR REPLACE FUNCTION accounting_guard_supplier_bill_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_receipt_id uuid; receipt_quantity bigint; already_billed bigint;
BEGIN
  SELECT r.receipt_id, r.quantity_milli INTO parent_receipt_id, receipt_quantity
    FROM accounting_stock_receipt_lines AS r
    WHERE r.id = NEW.receipt_line_id AND r.organization_id = NEW.organization_id AND r.book_id = NEW.book_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown supplier receipt line' USING ERRCODE = '23503'; END IF;
  IF NOT EXISTS (SELECT 1 FROM accounting_supplier_bills AS b WHERE b.id = NEW.bill_id AND b.organization_id = NEW.organization_id
    AND b.book_id = NEW.book_id AND b.receipt_id = parent_receipt_id) THEN
    RAISE EXCEPTION 'Supplier bill line does not match its receipt' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(sum(sl.quantity_milli), 0) INTO already_billed FROM accounting_supplier_bill_lines AS sl
    WHERE sl.organization_id = NEW.organization_id AND sl.book_id = NEW.book_id AND sl.receipt_line_id = NEW.receipt_line_id;
  IF already_billed + NEW.quantity_milli > receipt_quantity THEN RAISE EXCEPTION 'Supplier bill exceeds received quantity' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
