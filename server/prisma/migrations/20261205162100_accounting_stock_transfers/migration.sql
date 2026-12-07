ALTER TABLE accounting_stock_movements ADD COLUMN target_branch_id uuid;
ALTER TABLE accounting_stock_movements ADD CONSTRAINT accounting_stock_movement_target_branch_fkey
  FOREIGN KEY (organization_id, target_branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT;
ALTER TABLE accounting_stock_movements ADD CONSTRAINT accounting_stock_transfer_target_check
  CHECK ((movement_kind = 'transfer' AND target_branch_id IS NOT NULL AND target_branch_id <> branch_id)
      OR (movement_kind <> 'transfer' AND target_branch_id IS NULL));
ALTER TABLE accounting_stock_layers DROP CONSTRAINT accounting_stock_layers_organization_id_book_id_receipt_lin_key;
ALTER TABLE accounting_stock_layers ADD CONSTRAINT accounting_stock_layers_receipt_branch_key
  UNIQUE (organization_id, book_id, receipt_line_id, branch_id);
