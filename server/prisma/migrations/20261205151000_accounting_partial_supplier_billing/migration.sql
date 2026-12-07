DROP INDEX IF EXISTS "accounting_supplier_bills_receipt_key";
DROP INDEX IF EXISTS "accounting_supplier_bill_lines_receipt_line_key";
CREATE INDEX "accounting_supplier_bills_due_idx" ON "accounting_supplier_bills"("organization_id", "book_id", "due_day");

CREATE FUNCTION accounting_guard_supplier_bill() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE receipt_supplier uuid; receipt_branch uuid;
BEGIN
  SELECT supplier_id, branch_id INTO receipt_supplier, receipt_branch FROM accounting_stock_receipts
    WHERE id = NEW.receipt_id AND organization_id = NEW.organization_id AND book_id = NEW.book_id FOR UPDATE;
  IF NOT FOUND OR receipt_supplier <> NEW.supplier_id OR receipt_branch <> NEW.branch_id THEN
    RAISE EXCEPTION 'Supplier bill does not match its receipt' USING ERRCODE = '23514';
  END IF;
  IF NEW.due_day < NEW.invoice_day THEN RAISE EXCEPTION 'Supplier bill due date precedes invoice date' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_supplier_bill_parent_guard BEFORE INSERT ON "accounting_supplier_bills"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_supplier_bill();

CREATE FUNCTION accounting_guard_supplier_bill_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE receipt_id uuid; receipt_quantity bigint; already_billed bigint;
BEGIN
  SELECT r.receipt_id, r.quantity_milli INTO receipt_id, receipt_quantity
    FROM accounting_stock_receipt_lines r
    WHERE r.id = NEW.receipt_line_id AND r.organization_id = NEW.organization_id AND r.book_id = NEW.book_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown supplier receipt line' USING ERRCODE = '23503'; END IF;
  IF NOT EXISTS (SELECT 1 FROM accounting_supplier_bills b WHERE b.id = NEW.bill_id AND b.organization_id = NEW.organization_id
    AND b.book_id = NEW.book_id AND b.receipt_id = receipt_id) THEN
    RAISE EXCEPTION 'Supplier bill line does not match its receipt' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(sum(quantity_milli), 0) INTO already_billed FROM accounting_supplier_bill_lines
    WHERE organization_id = NEW.organization_id AND book_id = NEW.book_id AND receipt_line_id = NEW.receipt_line_id;
  IF already_billed + NEW.quantity_milli > receipt_quantity THEN RAISE EXCEPTION 'Supplier bill exceeds received quantity' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_supplier_bill_line_parent_guard BEFORE INSERT ON "accounting_supplier_bill_lines"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_supplier_bill_line();

CREATE FUNCTION accounting_guard_supplier_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bill_branch uuid; bill_total bigint; already_paid bigint;
BEGIN
  SELECT branch_id, total_minor INTO bill_branch, bill_total FROM accounting_supplier_bills
    WHERE id = NEW.bill_id AND organization_id = NEW.organization_id AND book_id = NEW.book_id FOR UPDATE;
  IF NOT FOUND OR bill_branch <> NEW.branch_id THEN RAISE EXCEPTION 'Supplier payment does not match bill branch' USING ERRCODE = '23514'; END IF;
  SELECT COALESCE(sum(amount_minor), 0) INTO already_paid FROM accounting_supplier_payments
    WHERE organization_id = NEW.organization_id AND book_id = NEW.book_id AND bill_id = NEW.bill_id;
  IF already_paid + NEW.amount_minor > bill_total THEN RAISE EXCEPTION 'Supplier payment exceeds bill balance' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_supplier_payment_parent_guard BEFORE INSERT ON "accounting_supplier_payments"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_supplier_payment();
