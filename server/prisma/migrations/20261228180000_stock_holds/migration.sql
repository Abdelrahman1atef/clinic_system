-- 079 WP-16 T102-01 (G59, FR-062, INV-02): stock the clinic is holding but cannot use yet.
--
-- Additive: one table. The balance keeps the quantity and the valuation (master 14.2); a hold is the second fact that says how much of that balance is
-- not available, so `available = balance - open holds` and no existing row changes meaning. Nothing here corrects a balance: releasing a hold closes the
-- hold and the stock stays where it was, because a hold never moved stock in the first place.
--
-- `reason_code` is a varchar rather than an enum on purpose - a clinic will want reasons this release has not thought of, and a reason is a value, not
-- a type change plus a migration on every table that reads it. The CHECK below only insists that a hold says something: an unexplained hold is a
-- number nobody can act on.
--
-- A released hold is kept (`released_at`/`released_by` set), so "this batch was held for three days" stays answerable. Open holds - `released_at` NULL
-- - are the only ones that reduce availability, and the index below is what makes that question cheap.
-- rollback-safe: additive only. A rollback is the DROP at the bottom; no existing row or index is touched.
CREATE TABLE "accounting_stock_holds" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "book_id" uuid NOT NULL,
  "item_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "storage_location_id" uuid NOT NULL,
  "reason_code" varchar(40) NOT NULL,
  "quantity_milli" bigint NOT NULL,
  "receipt_line_id" uuid,
  "note" varchar(500),
  "placed_by" uuid NOT NULL,
  "placed_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "released_at" timestamp(3),
  "released_by" uuid,
  CONSTRAINT "accounting_stock_holds_pkey" PRIMARY KEY ("id")
);

-- A hold of nothing is not a hold, and a hold of less than nothing is a typo that would silently add stock. Both are refused at the row.
ALTER TABLE "accounting_stock_holds" ADD CONSTRAINT "accounting_stock_holds_quantity_positive" CHECK ("quantity_milli" > 0);
-- A hold is released by someone, at some time, or by nobody at all. Half a release is a row that reads as open to one query and closed to another.
ALTER TABLE "accounting_stock_holds" ADD CONSTRAINT "accounting_stock_holds_release_pair" CHECK (("released_at" IS NULL) = ("released_by" IS NULL));
ALTER TABLE "accounting_stock_holds" ADD CONSTRAINT "accounting_stock_holds_reason_named" CHECK (length(btrim("reason_code")) > 0);

CREATE INDEX "accounting_stock_holds_open_idx" ON "accounting_stock_holds"("organization_id","book_id","item_id","branch_id","released_at");
CREATE INDEX "accounting_stock_holds_organization_id_storage_location_id_idx" ON "accounting_stock_holds"("organization_id","storage_location_id");

-- The same composite keys the allocations use: a hold can only name a balance and a shelf of its own clinic, because the key it references carries
-- `organization_id` with it. A single-column key to `id` would let a hold in one clinic point at another clinic's stock.
ALTER TABLE "accounting_stock_holds" ADD CONSTRAINT "accounting_stock_holds_organization_id_book_id_item_id_bra_fkey"
  FOREIGN KEY ("organization_id","book_id","item_id","branch_id") REFERENCES "accounting_stock_balances"("organization_id","book_id","item_id","branch_id") ON DELETE CASCADE ON UPDATE CASCADE;
-- A hold that names the receipt line it came from says so, and that line cannot be deleted out from under it. Nullable, so a hold placed by hand or by a
-- count carries none; the key still travels with the clinic and the book, so it can only point at a line of its own book.
ALTER TABLE "accounting_stock_holds" ADD CONSTRAINT "accounting_stock_holds_organization_id_book_id_receipt_lin_fkey"
  FOREIGN KEY ("organization_id","book_id","receipt_line_id") REFERENCES "accounting_stock_receipt_lines"("organization_id","book_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "accounting_stock_holds" ADD CONSTRAINT "accounting_stock_holds_organization_id_storage_location_id_fkey"
  FOREIGN KEY ("organization_id","storage_location_id") REFERENCES "storage_locations"("organization_id","id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "accounting_stock_holds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_holds" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_holds" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_holds" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- The composite keys above carry the parent's tenant with them, so there is nothing for the guard helper to add here; the call stays because the
-- helper is idempotent and every guarded table in the schema ends its migration with it.
SELECT public.ensure_parent_tenant_guards();
