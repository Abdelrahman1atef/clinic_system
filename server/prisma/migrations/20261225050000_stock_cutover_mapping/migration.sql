-- 079 WP-15 T122-01: the stock cutover mapping, written as evidence before the cutover runs.
CREATE TABLE "accounting_stock_cutover_runs" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "book_id" uuid NOT NULL,
  "manifest_fingerprint" varchar(64) NOT NULL,
  "generated_by" uuid NOT NULL,
  "generated_at" timestamptz(6) NOT NULL DEFAULT now(),
  "counts" jsonb NOT NULL,
  "refused_count" integer NOT NULL,
  CONSTRAINT "accounting_stock_cutover_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_stock_cutover_runs_organization_id_book_id_id_key" UNIQUE ("organization_id", "book_id", "id")
);
-- Postgres truncates an identifier at 63 characters and Prisma names these itself; spelling the truncated names here is what keeps the two in
-- agreement, so the drift floor does not grow for a table this package adds (#710).
CREATE INDEX "accounting_stock_cutover_runs_organization_id_book_id_gener_idx"
  ON "accounting_stock_cutover_runs"("organization_id", "book_id", "generated_at");

CREATE TABLE "accounting_stock_cutover_mappings" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "book_id" uuid NOT NULL,
  "run_id" uuid NOT NULL,
  "source_kind" varchar(16) NOT NULL,
  "source_ref" varchar(120) NOT NULL,
  "identity_key" varchar(200) NOT NULL,
  "target_ref" varchar(120),
  "refusal_reason" varchar(80),
  CONSTRAINT "accounting_stock_cutover_mappings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_stock_cutover_mappings_organization_id_book_id_r_key" UNIQUE ("organization_id", "book_id", "run_id", "source_kind", "source_ref"),
  CONSTRAINT "accounting_stock_cutover_mappings_run_fkey" FOREIGN KEY ("organization_id", "book_id", "run_id")
    REFERENCES "accounting_stock_cutover_runs"("organization_id", "book_id", "id") ON DELETE RESTRICT
);
CREATE INDEX "accounting_stock_cutover_mappings_organization_id_book_id_r_idx"
  ON "accounting_stock_cutover_mappings"("organization_id", "book_id", "run_id", "source_kind");

ALTER TABLE "accounting_stock_cutover_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_cutover_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_cutover_runs" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_cutover_runs" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "accounting_stock_cutover_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_cutover_mappings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_cutover_mappings" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_cutover_mappings" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
