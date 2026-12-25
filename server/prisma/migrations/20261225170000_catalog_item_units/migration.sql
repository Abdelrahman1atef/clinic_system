-- 079 WP-16 T099-03 (G57 G71, FR-059, INV-10): the units an item is bought and consumed in, and the exact ratio that ties each one to the item's base unit.
-- The ratio is an integer over an integer - one of this unit is numerator/denominator of the base unit - so every conversion is integer arithmetic on
-- thousandths and a quantity that would need rounding is refused by the service rather than rounded here. The base unit is not a row: it is the 1/1 anchor.
CREATE TABLE "catalog_item_units" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "catalog_item_id" uuid NOT NULL,
  "name" varchar(32) NOT NULL,
  "name_ar" varchar(32),
  "is_purchase" boolean NOT NULL DEFAULT false,
  "is_consumption" boolean NOT NULL DEFAULT false,
  "numerator" BIGINT NOT NULL,
  "denominator" BIGINT NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_item_units_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_item_units_organization_id_catalog_item_id_name_key" UNIQUE ("organization_id", "catalog_item_id", "name"),
  CONSTRAINT "catalog_item_units_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "catalog_item_units_organization_id_catalog_item_id_fkey" FOREIGN KEY ("organization_id", "catalog_item_id")
    REFERENCES "catalog_items"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "catalog_item_units_organization_id_catalog_item_id_idx"
  ON "catalog_item_units"("organization_id", "catalog_item_id");

-- A ratio with a zero or negative side is not a unit, it is a division the conversion would have to refuse later; and a unit the clinic neither buys nor
-- consumes is a row nothing reads. Both are refused here so the service's rule and the table's rule are the same rule.
ALTER TABLE "catalog_item_units" ADD CONSTRAINT "catalog_item_units_numerator_check" CHECK ("numerator" > 0);
ALTER TABLE "catalog_item_units" ADD CONSTRAINT "catalog_item_units_denominator_check" CHECK ("denominator" > 0);
ALTER TABLE "catalog_item_units" ADD CONSTRAINT "catalog_item_units_role_check" CHECK ("is_purchase" OR "is_consumption");

ALTER TABLE "catalog_item_units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_item_units" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "catalog_item_units" AS PERMISSIVE FOR ALL TO PUBLIC
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "catalog_item_units" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
