-- 079 (#1002): stock that arrives without a supplier - a sample, a gift, a return from another branch - has nowhere to go
-- today: supplier_id is NOT NULL, so the only way to record it is to invent a supplier and an invoice number.
--
-- `source` says where the stock came from. The default is the backfill, not an UPDATE: every existing row has a supplier
-- (the column was NOT NULL), so 'purchase' is correct for all of them by construction, and no receipt_number changes.
--
-- supplier_id loses NOT NULL. "A purchase has a supplier" moves into a CHECK, added NOT VALID and validated in the next
-- statement so the ADD does not hold a lock while it scans its proof; the VALIDATE still proves the rows that are there.
--
-- A supplier-less receipt cannot rely on @@unique(organization_id, book_id, supplier_id, receipt_number): Postgres treats
-- NULLs as distinct, so that index stops applying to exactly the rows that need it. The partial index below is what keeps
-- two supplier-less receipts apart; the sequence only produces the display number.
-- rollback-safe: additive only. No row is rewritten and no existing index is dropped. A rollback is the DROPs at the
-- bottom; supplier_id can only be made NOT NULL again after the supplier-less rows written since this release are gone.
CREATE TYPE "AccountingStockReceiptSource" AS ENUM ('purchase', 'gift_or_sample', 'return', 'transfer');

ALTER TABLE accounting_stock_receipts
  ADD COLUMN source "AccountingStockReceiptSource" NOT NULL DEFAULT 'purchase';

ALTER TABLE accounting_stock_receipts ALTER COLUMN supplier_id DROP NOT NULL;

ALTER TABLE accounting_stock_receipts
  ADD CONSTRAINT accounting_stock_receipts_purchase_needs_supplier
  CHECK (source <> 'purchase' OR supplier_id IS NOT NULL) NOT VALID;
ALTER TABLE accounting_stock_receipts VALIDATE CONSTRAINT accounting_stock_receipts_purchase_needs_supplier;

CREATE SEQUENCE accounting_sample_receipt_seq;

CREATE UNIQUE INDEX accounting_stock_receipts_generated_number
  ON accounting_stock_receipts(organization_id, book_id, receipt_number)
  WHERE supplier_id IS NULL;

-- rollback:
-- DROP INDEX accounting_stock_receipts_generated_number;
-- DROP SEQUENCE accounting_sample_receipt_seq;
-- ALTER TABLE accounting_stock_receipts DROP CONSTRAINT accounting_stock_receipts_purchase_needs_supplier;
-- ALTER TABLE accounting_stock_receipts ALTER COLUMN supplier_id SET NOT NULL;  -- only after the supplier-less rows are deleted
-- ALTER TABLE accounting_stock_receipts DROP COLUMN source;
-- DROP TYPE "AccountingStockReceiptSource";
