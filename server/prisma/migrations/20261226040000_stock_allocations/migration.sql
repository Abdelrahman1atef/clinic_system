-- 079 WP-16 T100-02 (G58, FR-061, INV-01): where the stock of a branch actually sits.
--
-- Additive: one table, one unique index on an existing one, and nothing that exists changes shape. The branch balance keeps the quantity and the
-- valuation (master §14.2); an allocation is the detail beneath it and carries quantity only, so the two can disagree about where stock is but never
-- about what it is worth. The invariant - the allocations of one balance sum to that balance's quantity - is checked by `reconcileStockAllocations`,
-- which reports a difference with the rows named. Nothing here corrects one: an adjusting row would hide the finding it exists to raise.
CREATE TABLE "accounting_stock_allocations" (
  "organization_id" uuid NOT NULL,
  "book_id" uuid NOT NULL,
  "item_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "storage_location_id" uuid NOT NULL,
  "quantity_milli" bigint NOT NULL DEFAULT 0,
  "updated_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_stock_allocations_pkey" PRIMARY KEY ("organization_id","book_id","item_id","branch_id","storage_location_id")
);

-- The pair the composite foreign key below points at: an allocation can only name a location of its own clinic, because the key it references
-- carries `organization_id` with it. A single-column key to `id` would let a row in one clinic point at another clinic's shelf.
CREATE UNIQUE INDEX "storage_locations_organization_id_id_key" ON "storage_locations"("organization_id","id");

CREATE INDEX "accounting_stock_allocations_organization_id_storage_locati_idx" ON "accounting_stock_allocations"("organization_id","storage_location_id");

-- Cascading from the balance: an allocation is a view of that row, so when the balance goes the view goes with it. Restricted on the location:
-- a shelf that still holds stock is not deleted out from under it, which is what T101's move has to resolve first.
ALTER TABLE "accounting_stock_allocations" ADD CONSTRAINT "accounting_stock_allocations_organization_id_book_id_item__fkey"
  FOREIGN KEY ("organization_id","book_id","item_id","branch_id") REFERENCES "accounting_stock_balances"("organization_id","book_id","item_id","branch_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "accounting_stock_allocations" ADD CONSTRAINT "accounting_stock_allocations_organization_id_storage_locat_fkey"
  FOREIGN KEY ("organization_id","storage_location_id") REFERENCES "storage_locations"("organization_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "accounting_stock_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_allocations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_allocations" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_allocations" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- The composite keys above carry the parent's tenant with them, so there is nothing for the guard helper to add here; the call stays because the
-- helper is idempotent and every guarded table in the schema ends its migration with it.
SELECT public.ensure_parent_tenant_guards();
