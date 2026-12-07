ALTER TABLE accounting_stock_movements ADD COLUMN supplier_bill_id uuid;
ALTER TABLE accounting_stock_movements ADD COLUMN supplier_credit_minor bigint NOT NULL DEFAULT 0 CHECK (supplier_credit_minor >= 0);
ALTER TABLE accounting_stock_movements ADD COLUMN supplier_tax_minor bigint NOT NULL DEFAULT 0 CHECK (supplier_tax_minor >= 0);
ALTER TABLE accounting_stock_movements ADD CONSTRAINT accounting_stock_movement_supplier_bill_fkey
  FOREIGN KEY (organization_id, book_id, supplier_bill_id) REFERENCES accounting_supplier_bills(organization_id, book_id, id) ON DELETE RESTRICT;
ALTER TABLE accounting_stock_movements ADD CONSTRAINT accounting_stock_return_bill_check
  CHECK ((movement_kind = 'return' AND supplier_bill_id IS NOT NULL) OR (movement_kind <> 'return' AND supplier_bill_id IS NULL));
ALTER TABLE accounting_stock_movement_lines ADD COLUMN supplier_bill_line_id uuid;
ALTER TABLE accounting_stock_movement_lines ADD CONSTRAINT accounting_stock_movement_bill_line_fkey
  FOREIGN KEY (organization_id, book_id, supplier_bill_line_id) REFERENCES accounting_supplier_bill_lines(organization_id, book_id, id) ON DELETE RESTRICT;
CREATE INDEX accounting_stock_movement_bill_idx ON accounting_stock_movements(organization_id, book_id, supplier_bill_id, movement_kind);
