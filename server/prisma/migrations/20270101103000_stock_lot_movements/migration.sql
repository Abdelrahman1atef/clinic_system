-- 079 WP-16 T103-01 (G59, FR-062, FR-064, INV-04): the lots a movement physically took from, or put on, one shelf.
--
-- Additive and behaviour-free on its own: one table arrives, nothing existing changes and nothing is backfilled. It exists because a movement line is a cost
-- line - one per layer under FIFO, one per item under moving average - and its quantity and value are what the movement total, the posting payload and every
-- reader that sums movement lines are built from. The batch a movement touched is a second dimension, so it is recorded here keyed on the movement, and a
-- reversal can put back the exact lots and shelves the movement took instead of putting the quantity back as stock with no lot behind it.
--
-- A movement written before this table existed has no rows here. Its reversal refuses rather than restoring quantity without its batch - see
-- `reverseStockMovement` and tests/accounting/stock-lot-movements.test.ts.

CREATE TABLE "accounting_stock_lot_movements" (
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "item_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "storage_location_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "quantity_milli" BIGINT NOT NULL,

    CONSTRAINT "stock_lot_movements_pkey" PRIMARY KEY ("organization_id", "book_id", "movement_id", "sequence")
);

-- What a recall reads: every movement that took or placed this lot.
CREATE INDEX "stock_lot_movements_lot_idx" ON "accounting_stock_lot_movements"("organization_id", "book_id", "lot_id");

-- The movement is the parent: the record is a detail of it and leaves with it. The lot and the shelf are facts about the stock and are never deleted from under
-- the record, so both are RESTRICT - the same shape the lot detail under a shelf allocation has.
ALTER TABLE "accounting_stock_lot_movements" ADD CONSTRAINT "stock_lot_movements_movement_fkey"
    FOREIGN KEY ("organization_id", "book_id", "movement_id") REFERENCES "accounting_stock_movements"("organization_id", "book_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "accounting_stock_lot_movements" ADD CONSTRAINT "stock_lot_movements_lot_fkey"
    FOREIGN KEY ("organization_id", "book_id", "item_id", "lot_id") REFERENCES "accounting_stock_lots"("organization_id", "book_id", "item_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "accounting_stock_lot_movements" ADD CONSTRAINT "stock_lot_movements_location_fkey"
    FOREIGN KEY ("organization_id", "storage_location_id") REFERENCES "storage_locations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Every org-scoped table carries the tenant policy and the bypass role, the same shape as `fulfilment_attempts`; `server/tests/architecture/rls.test.ts`
-- holds every table to it.
ALTER TABLE "accounting_stock_lot_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_lot_movements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_lot_movements" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_lot_movements" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();
