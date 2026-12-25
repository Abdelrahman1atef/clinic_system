-- 079 WP-18 T108/T109: purchasing requests, quotes and versioned orders, in WP-local tables.
--
-- Nothing here adds a column to the item. `catalog_item_id` names a row in the item register (WP-16 T099-01, merged as
-- #730) through a composite foreign key on (organization_id, catalog_item_id) -> catalog_items(organization_id, id). It is
-- nullable, so a purchasing line may describe something the clinic has never catalogued; when it does name an item, the
-- database now refuses a reference that does not exist.
--
-- `supplier_ref` is NOT organisation-scoped: `book_id` is mandatory and the composite foreign key below points at
-- accounting_suppliers(organization_id, book_id, id). Every document keeps a supplier_name snapshot as well, so a document
-- still reads correctly if the supplier is renamed.
CREATE TABLE "procurement_requests" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "reference" varchar(40) NOT NULL,
  "status" varchar(24) NOT NULL,
  "currency" varchar(3) NOT NULL,
  "needed_by" date,
  "note" varchar(500),
  "requested_by" uuid NOT NULL,
  "submitted_at" timestamp(3),
  "awarded_quote_id" uuid,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL,
  CONSTRAINT "procurement_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "procurement_requests_organization_id_id_key" UNIQUE ("organization_id", "id"),
  CONSTRAINT "procurement_requests_organization_id_reference_key" UNIQUE ("organization_id", "reference")
);

CREATE TABLE "procurement_request_lines" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "request_id" uuid NOT NULL,
  "line_number" integer NOT NULL,
  "catalog_item_id" uuid,
  "description" varchar(300) NOT NULL,
  "quantity_milli" bigint NOT NULL,
  "unit" varchar(24) NOT NULL,
  "note" varchar(300),
  CONSTRAINT "procurement_request_lines_pkey" PRIMARY KEY ("id"),
  -- The pair the quote line's foreign key points at: Postgres needs a unique constraint on the referenced columns.
  CONSTRAINT "procurement_request_lines_organization_id_id_key" UNIQUE ("organization_id", "id"),
  CONSTRAINT "procurement_request_lines_request_line_key" UNIQUE ("organization_id", "request_id", "line_number"),
  CONSTRAINT "procurement_request_lines_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id")
    REFERENCES "procurement_requests"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "procurement_request_lines_organization_id_catalog_item_id_fkey" FOREIGN KEY ("organization_id", "catalog_item_id")
    REFERENCES "catalog_items"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "procurement_quotes" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "request_id" uuid NOT NULL,
  "book_id" uuid NOT NULL,
  "supplier_ref" uuid NOT NULL,
  "supplier_name" varchar(200) NOT NULL,
  "currency" varchar(3) NOT NULL,
  "valid_until" date,
  "freight_minor" bigint NOT NULL DEFAULT 0,
  "discount_minor" bigint NOT NULL DEFAULT 0,
  "status" varchar(24) NOT NULL,
  "received_on" date NOT NULL,
  "note" varchar(500),
  "created_by" uuid NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "procurement_quotes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "procurement_quotes_organization_id_id_key" UNIQUE ("organization_id", "id"),
  CONSTRAINT "procurement_quotes_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id")
    REFERENCES "procurement_requests"("organization_id", "id") ON DELETE RESTRICT,
  -- The supplier resolves inside the book, not merely inside the organisation: AccountingSupplier is keyed
  -- (organization_id, book_id, id) and every receipt and bill names it that way. An unactivated book is fine.
  CONSTRAINT "procurement_quotes_organization_id_book_id_supplier_ref_fkey" FOREIGN KEY ("organization_id", "book_id", "supplier_ref")
    REFERENCES "accounting_suppliers"("organization_id", "book_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "procurement_quote_lines" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "quote_id" uuid NOT NULL,
  "request_line_id" uuid NOT NULL,
  "quantity_milli" bigint NOT NULL,
  "unit_price_minor" bigint NOT NULL,
  "lead_time_days" integer,
  "note" varchar(300),
  CONSTRAINT "procurement_quote_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "procurement_quote_lines_quote_line_key" UNIQUE ("organization_id", "quote_id", "request_line_id"),
  CONSTRAINT "procurement_quote_lines_organization_id_quote_id_fkey" FOREIGN KEY ("organization_id", "quote_id")
    REFERENCES "procurement_quotes"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "procurement_quote_lines_organization_id_request_line_id_fkey" FOREIGN KEY ("organization_id", "request_line_id")
    REFERENCES "procurement_request_lines"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "procurement_orders" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "request_id" uuid,
  "book_id" uuid NOT NULL,
  "supplier_ref" uuid NOT NULL,
  "supplier_name" varchar(200) NOT NULL,
  "currency" varchar(3) NOT NULL,
  "status" varchar(24) NOT NULL,
  "current_revision_no" integer NOT NULL,
  "approved_revision_no" integer,
  "committed_at" timestamp(3),
  "created_by" uuid NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL,
  CONSTRAINT "procurement_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "procurement_orders_organization_id_id_key" UNIQUE ("organization_id", "id"),
  CONSTRAINT "procurement_orders_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id")
    REFERENCES "procurement_requests"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "procurement_orders_organization_id_book_id_supplier_ref_fkey" FOREIGN KEY ("organization_id", "book_id", "supplier_ref")
    REFERENCES "accounting_suppliers"("organization_id", "book_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "procurement_order_revisions" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "revision_no" integer NOT NULL,
  "currency" varchar(3) NOT NULL,
  "subtotal_minor" bigint NOT NULL,
  "freight_minor" bigint NOT NULL DEFAULT 0,
  "discount_minor" bigint NOT NULL DEFAULT 0,
  "total_minor" bigint NOT NULL,
  "change_note" varchar(500),
  "created_by" uuid NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "procurement_order_revisions_pkey" PRIMARY KEY ("id"),
  -- The pair the revision line's and the approval's foreign keys point at.
  CONSTRAINT "procurement_order_revisions_organization_id_id_key" UNIQUE ("organization_id", "id"),
  CONSTRAINT "procurement_order_revisions_order_revision_key" UNIQUE ("organization_id", "order_id", "revision_no"),
  CONSTRAINT "procurement_order_revisions_organization_id_order_id_fkey" FOREIGN KEY ("organization_id", "order_id")
    REFERENCES "procurement_orders"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "procurement_order_revision_lines" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "revision_id" uuid NOT NULL,
  "line_number" integer NOT NULL,
  "catalog_item_id" uuid,
  "description" varchar(300) NOT NULL,
  "quantity_milli" bigint NOT NULL,
  "unit" varchar(24) NOT NULL,
  "unit_price_minor" bigint NOT NULL,
  "line_total_minor" bigint NOT NULL,
  CONSTRAINT "procurement_order_revision_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "procurement_order_rev_lines_rev_line_key" UNIQUE ("organization_id", "revision_id", "line_number"),
  CONSTRAINT "procurement_order_rev_lines_org_revision_fkey" FOREIGN KEY ("organization_id", "revision_id")
    REFERENCES "procurement_order_revisions"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "procurement_order_rev_lines_organization_id_catalog_item_id_fkey" FOREIGN KEY ("organization_id", "catalog_item_id")
    REFERENCES "catalog_items"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "procurement_order_approvals" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "revision_id" uuid NOT NULL,
  "revision_no" integer NOT NULL,
  "decision" varchar(16) NOT NULL,
  "decided_by" uuid NOT NULL,
  "decided_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "note" varchar(500),
  CONSTRAINT "procurement_order_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "procurement_order_approvals_revision_key" UNIQUE ("organization_id", "order_id", "revision_id"),
  CONSTRAINT "procurement_order_approvals_organization_id_order_id_fkey" FOREIGN KEY ("organization_id", "order_id")
    REFERENCES "procurement_orders"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "procurement_order_approvals_organization_id_revision_id_fkey" FOREIGN KEY ("organization_id", "revision_id")
    REFERENCES "procurement_order_revisions"("organization_id", "id") ON DELETE RESTRICT
);

-- The awarded quote is an organisation-scoped reference to a real quote, so a request cannot point at another clinic's row.
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_organization_id_awarded_quote_id_fkey"
  FOREIGN KEY ("organization_id", "awarded_quote_id") REFERENCES "procurement_quotes"("organization_id", "id") ON DELETE RESTRICT;

-- The three indexes the schema declares. There is deliberately no separate index on procurement_order_revisions(order_id):
-- the unique key (organization_id, order_id, revision_no) already indexes that prefix.
CREATE INDEX "procurement_requests_organization_id_status_created_at_idx" ON "procurement_requests"("organization_id", "status", "created_at");
CREATE INDEX "procurement_quotes_organization_id_request_id_idx" ON "procurement_quotes"("organization_id", "request_id");
CREATE INDEX "procurement_orders_organization_id_status_created_at_idx" ON "procurement_orders"("organization_id", "status", "created_at");

-- A document is only externally committed once the approver approved the revision that is current, so the database refuses
-- the contradictory state rather than trusting the service layer to have remembered it.
ALTER TABLE "procurement_orders" ADD CONSTRAINT "procurement_orders_commit_after_approval_check"
  CHECK ("committed_at" IS NULL OR ("status" = 'committed' AND "approved_revision_no" IS NOT NULL AND "approved_revision_no" = "current_revision_no"));
ALTER TABLE "procurement_orders" ADD CONSTRAINT "procurement_orders_revision_positive_check" CHECK ("current_revision_no" >= 1);
ALTER TABLE "procurement_request_lines" ADD CONSTRAINT "procurement_request_lines_quantity_check" CHECK ("quantity_milli" > 0);
ALTER TABLE "procurement_quote_lines" ADD CONSTRAINT "procurement_quote_lines_quantity_check" CHECK ("quantity_milli" > 0);
ALTER TABLE "procurement_order_revision_lines" ADD CONSTRAINT "procurement_order_revision_lines_quantity_check" CHECK ("quantity_milli" > 0);
ALTER TABLE "procurement_order_approvals" ADD CONSTRAINT "procurement_order_approvals_decision_check" CHECK ("decision" IN ('approved', 'rejected'));

ALTER TABLE "procurement_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_requests" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_requests" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "procurement_request_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_request_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_request_lines" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_request_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "procurement_quotes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_quotes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_quotes" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_quotes" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "procurement_quote_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_quote_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_quote_lines" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_quote_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "procurement_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_orders" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_orders" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "procurement_order_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_order_revisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_order_revisions" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_order_revisions" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "procurement_order_revision_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_order_revision_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_order_revision_lines" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_order_revision_lines" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "procurement_order_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_order_approvals" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_order_approvals" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "procurement_order_approvals" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
