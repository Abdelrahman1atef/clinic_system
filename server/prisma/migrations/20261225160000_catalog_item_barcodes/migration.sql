-- 079 WP-16 T099-02 (G57, FR-059): the barcodes an item is scanned by. Unique per organisation, because a barcode that resolved to two items would let a scanner
-- pick either; the item is reached through (organization_id, catalog_item_id) so a row cannot name another clinic's item.
CREATE TABLE "catalog_item_barcodes" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "catalog_item_id" uuid NOT NULL,
  "barcode" varchar(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_item_barcodes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_item_barcodes_organization_id_barcode_key" UNIQUE ("organization_id", "barcode"),
  CONSTRAINT "catalog_item_barcodes_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "catalog_item_barcodes_organization_id_catalog_item_id_fkey" FOREIGN KEY ("organization_id", "catalog_item_id")
    REFERENCES "catalog_items"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "catalog_item_barcodes_organization_id_catalog_item_id_idx"
  ON "catalog_item_barcodes"("organization_id", "catalog_item_id");

ALTER TABLE "catalog_item_barcodes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_item_barcodes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "catalog_item_barcodes" AS PERMISSIVE FOR ALL TO PUBLIC
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "catalog_item_barcodes" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
