-- 079 WP-16 T103-01 (G59, FR-062, INV-04): lots, expiry, and the lot detail beneath a shelf's allocation.
--
-- Additive and behaviour-free. Two tables and one column arrive; nothing existing changes, and nothing is backfilled. Stock received before this
-- migration carries the printed lot number on its receipt line and no lot row behind it, which is what "untracked" means, and the flag that would make
-- a lot required is off for every item. The rollback is the two DROP TABLEs and the column drop: no other row is affected.

CREATE TABLE "accounting_stock_lots" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "lot_number" VARCHAR(100) NOT NULL,
    "expires_on" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounting_stock_lots_pkey" PRIMARY KEY ("id")
);

-- One lot number per item per clinic: a supplier's number identifies the batch, not the delivery, and a recall has to find every receipt of it.
CREATE UNIQUE INDEX "stock_lots_org_book_item_number_key" ON "accounting_stock_lots"("organization_id", "book_id", "item_id", "lot_number");
-- The triple the receipt line's and the lot allocation's foreign keys point at: the clinic, the book and the item. Both links check all three, so a line
-- or a shelf detail cannot name another clinic's lot and cannot name another item's lot either - the second is the one a recall would get wrong, because a
-- mis-pointed line puts a different product into its answer.
CREATE UNIQUE INDEX "stock_lots_org_book_item_id_key" ON "accounting_stock_lots"("organization_id", "book_id", "item_id", "id");
-- What FEFO reads: this item's lots in expiry order.
CREATE INDEX "stock_lots_expiry_idx" ON "accounting_stock_lots"("organization_id", "book_id", "item_id", "expires_on");

ALTER TABLE "accounting_stock_lots" ADD CONSTRAINT "stock_lots_book_fkey"
    FOREIGN KEY ("organization_id", "book_id") REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "accounting_stock_lots" ADD CONSTRAINT "stock_lots_item_fkey"
    FOREIGN KEY ("organization_id", "book_id", "item_id") REFERENCES "accounting_stock_items"("organization_id", "book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- How much of one lot sits on one shelf. The allocation stays the quantity that agrees with the branch balance; this is the lot detail under it, so a
-- shelf holding two lots has one allocation and two rows here, and the quantity no lot claims is the untracked stock a clinic already had.
CREATE TABLE "accounting_stock_lot_allocations" (
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "storage_location_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "quantity_milli" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_lot_allocations_pkey" PRIMARY KEY ("organization_id", "book_id", "item_id", "branch_id", "storage_location_id", "lot_id")
);

CREATE INDEX "stock_lot_allocations_location_idx" ON "accounting_stock_lot_allocations"("organization_id", "storage_location_id");
CREATE INDEX "stock_lot_allocations_lot_idx" ON "accounting_stock_lot_allocations"("organization_id", "book_id", "lot_id");

-- The shelf total it details: a lot allocation cannot exist without the allocation it is under, and leaves with it.
ALTER TABLE "accounting_stock_lot_allocations" ADD CONSTRAINT "stock_lot_allocations_shelf_fkey"
    FOREIGN KEY ("organization_id", "book_id", "item_id", "branch_id", "storage_location_id")
    REFERENCES "accounting_stock_allocations"("organization_id", "book_id", "item_id", "branch_id", "storage_location_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "accounting_stock_lot_allocations" ADD CONSTRAINT "stock_lot_allocations_lot_fkey"
    FOREIGN KEY ("organization_id", "book_id", "item_id", "lot_id") REFERENCES "accounting_stock_lots"("organization_id", "book_id", "item_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The receipt line names the lot it is an instance of. Nullable, and null is a fact rather than a gap: this release never manufactures a lot out of the
-- printed text, so every line written before today keeps its number as text and points at no lot.
ALTER TABLE "accounting_stock_receipt_lines" ADD COLUMN "lot_id" UUID;
ALTER TABLE "accounting_stock_receipt_lines" ADD CONSTRAINT "stock_receipt_lines_lot_fkey"
    FOREIGN KEY ("organization_id", "book_id", "item_id", "lot_id") REFERENCES "accounting_stock_lots"("organization_id", "book_id", "item_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The flag that makes a lot required, off for every item, so no clinic's behaviour changes when the column arrives.
ALTER TABLE "catalog_items" ADD COLUMN "tracks_lots" BOOLEAN NOT NULL DEFAULT false;

-- Every org-scoped table carries the tenant policy and the bypass role, the same shape as `fulfilment_attempts`; `server/tests/architecture/rls.test.ts`
-- holds every table to it.
ALTER TABLE "accounting_stock_lots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_lots" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_lots" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_lots" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "accounting_stock_lot_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_lot_allocations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_lot_allocations" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_lot_allocations" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();
