-- 079 WP-16 T099-01: the universal item identity. A catalogue row belongs to the organisation rather than to a book, so a clinic that bought inventory and
-- not bookkeeping has one; the book's own item points at it instead of being the identity itself. Barcodes (T099-02) and units with their exact
-- conversions (T099-03) hang off the row this migration creates.
CREATE TABLE "catalog_categories" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" varchar(120) NOT NULL,
  "name_ar" varchar(120) NOT NULL,
  "sort_order" smallint NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT "catalog_categories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_categories_organization_id_name_key" UNIQUE ("organization_id", "name"),
  -- The parent-tenant guard: a child reaches a category through (organization_id, id), so a row can never point at another clinic's category.
  CONSTRAINT "catalog_categories_organization_id_id_key" UNIQUE ("organization_id", "id"),
  CONSTRAINT "catalog_categories_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "catalog_items" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "category_id" uuid,
  "sku" varchar(100) NOT NULL,
  "name" varchar(255) NOT NULL,
  "name_ar" varchar(255),
  "base_unit" varchar(32) NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT "catalog_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_items_organization_id_sku_key" UNIQUE ("organization_id", "sku"),
  CONSTRAINT "catalog_items_organization_id_id_key" UNIQUE ("organization_id", "id"),
  CONSTRAINT "catalog_items_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "catalog_items_organization_id_category_id_fkey" FOREIGN KEY ("organization_id", "category_id")
    REFERENCES "catalog_categories"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

ALTER TABLE "accounting_stock_items" ADD COLUMN "catalog_item_id" uuid;

-- The backfill keeps every book item's own id, so a catalogue row is addressable by the id anything already holding an item uses, and nothing that names an
-- item has to be rewritten. A book item is unique on (organization_id, book_id, sku) and a clinic has exactly one book (`accounting_books.organization_id`
-- is unique), so (organization_id, sku) cannot collide here.
INSERT INTO "catalog_items" ("id", "organization_id", "sku", "name", "base_unit", "active", "created_at", "updated_at")
SELECT "id", "organization_id", "sku", "name", "unit", "active", "created_at", "created_at"
FROM "accounting_stock_items";

UPDATE "accounting_stock_items" SET "catalog_item_id" = "id";

ALTER TABLE "accounting_stock_items" ADD CONSTRAINT "accounting_stock_items_organization_id_catalog_item_id_fkey"
  FOREIGN KEY ("organization_id", "catalog_item_id") REFERENCES "catalog_items"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "catalog_categories" AS PERMISSIVE FOR ALL TO PUBLIC
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "catalog_categories" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "catalog_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "catalog_items" AS PERMISSIVE FOR ALL TO PUBLIC
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "catalog_items" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
