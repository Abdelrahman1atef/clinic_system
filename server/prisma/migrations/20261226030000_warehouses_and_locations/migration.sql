-- 079 WP-16 T100-01 (G58, FR-060, INV-01): a branch holds warehouses, a warehouse holds storage locations, and stock says where it is.
--
-- Additive: two tables, no column added to anything that exists, and no existing query gains a warehouse predicate. The branch balance stays the
-- quantity and the valuation (master §14.2); a location is where a movement touched, not a second balance that can drift. T101 owns the allocation
-- writes and the reconciliation that proves location totals equal the branch balance - this task builds the model they hang on.
--
-- Every branch gets a default warehouse and a default location in this migration, because T101 has to put the stock that already exists somewhere
-- and a location that does not exist yet cannot be the default one. The backfill is idempotent: it inserts only for branches that have no warehouse.
CREATE TABLE "warehouses" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "code" varchar(40) NOT NULL,
  "name" varchar(120) NOT NULL,
  "name_ar" varchar(120),
  "is_default" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "storage_locations" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "warehouse_id" uuid NOT NULL,
  "code" varchar(40) NOT NULL,
  "name" varchar(120) NOT NULL,
  "name_ar" varchar(120),
  "is_default" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "storage_locations_pkey" PRIMARY KEY ("id")
);

-- Codes are how staff and the scanner name a place, so they are unique where they are spoken: a warehouse code inside its branch, a location code
-- inside its warehouse. Two branches may both have a MAIN warehouse, which is the point of scoping the first index by branch.
CREATE UNIQUE INDEX "warehouses_organization_id_branch_id_code_key" ON "warehouses"("organization_id", "branch_id", "code");
CREATE INDEX "warehouses_organization_id_branch_id_idx" ON "warehouses"("organization_id", "branch_id");
CREATE UNIQUE INDEX "storage_locations_organization_id_warehouse_id_code_key" ON "storage_locations"("organization_id", "warehouse_id", "code");
CREATE INDEX "storage_locations_organization_id_warehouse_id_idx" ON "storage_locations"("organization_id", "warehouse_id");

ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "storage_locations" ADD CONSTRAINT "storage_locations_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "storage_locations" ADD CONSTRAINT "storage_locations_warehouse_id_fkey"
  FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One default warehouse per branch and one default location per warehouse are enforced by the service inside the transaction that changes them,
-- not by a partial unique index: `is_default` is a flag Prisma cannot express a predicate over, and an index the schema cannot declare is a
-- difference `check-schema-drift` reports on every future migration. The service clears the previous default in the same transaction, and
-- `tests/warehouses` proves a second default is refused rather than left to a reader to assume.

ALTER TABLE "warehouses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "warehouses" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "warehouses" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "warehouses" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "storage_locations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "storage_locations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "storage_locations" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "storage_locations" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- Two single-column foreign keys between tenant tables: each needs its parent-tenant guard, which the helper adds and checks against the rows
-- already present. This is the same call every guarded table in the schema makes.
SELECT public.ensure_parent_tenant_guards();

-- The default every existing branch needs before anything can be allocated. `ON CONFLICT DO NOTHING` is not enough here because the id is
-- generated, so the insert is written as a filter: only branches with no warehouse at all are touched, which makes a re-run a no-op.
INSERT INTO "warehouses" ("id", "organization_id", "branch_id", "code", "name", "is_default")
SELECT gen_random_uuid(), b."organization_id", b."id", 'MAIN', 'Main store', true
  FROM "branches" b
 WHERE NOT EXISTS (SELECT 1 FROM "warehouses" w WHERE w."branch_id" = b."id");

INSERT INTO "storage_locations" ("id", "organization_id", "warehouse_id", "code", "name", "is_default")
SELECT gen_random_uuid(), w."organization_id", w."id", 'DEFAULT', 'Default location', true
  FROM "warehouses" w
 WHERE NOT EXISTS (SELECT 1 FROM "storage_locations" l WHERE l."warehouse_id" = w."id");
