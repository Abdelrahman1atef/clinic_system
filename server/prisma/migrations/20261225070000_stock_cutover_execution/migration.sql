-- 079 WP-15 T122-04: the cutover execution - one per organisation, gated on the T122-01 mapping evidence, resumable from the steps it recorded.
CREATE TABLE "accounting_stock_cutover_executions" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "book_id" uuid NOT NULL,
  "mapping_run_id" uuid,
  "instant" timestamptz(6) NOT NULL,
  "status" varchar(16) NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "blockers" jsonb,
  "comparison" jsonb,
  "started_by" uuid NOT NULL,
  "started_at" timestamptz(6) NOT NULL DEFAULT now(),
  "finished_at" timestamptz(6),
  CONSTRAINT "accounting_stock_cutover_executions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_stock_cutover_executions_organization_id_key" UNIQUE ("organization_id"),
  CONSTRAINT "accounting_stock_cutover_executions_organization_id_id_key" UNIQUE ("organization_id", "id"),
  -- A status the runner cannot interpret is worse than no row: the cutover either runs, completes or is refused.
  CONSTRAINT "accounting_stock_cutover_executions_status_check" CHECK ("status" IN ('running', 'completed', 'refused'))
);

-- Every name below is spelled in full rather than left to Prisma: Postgres truncates an identifier at 63 characters silently, and a truncated name here
-- and a generated one in Prisma are the same table with two different constraints (#710).
CREATE TABLE "accounting_stock_cutover_steps" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "execution_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "source_ref" varchar(120) NOT NULL,
  "done_at" timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT "accounting_stock_cutover_steps_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_stock_cutover_steps_execution_id_source_ref_key" UNIQUE ("execution_id", "source_ref"),
  -- Composite, so the step carries its organisation into the reference: a step cannot point at another clinic's execution, and this key needs no
  -- parent-tenant guard of its own (`rls-check` requires one for every single-column key between two clinic tables).
  CONSTRAINT "accounting_stock_cutover_steps_execution_id_fkey" FOREIGN KEY ("organization_id", "execution_id")
    REFERENCES "accounting_stock_cutover_executions"("organization_id", "id") ON DELETE RESTRICT
);

ALTER TABLE "accounting_stock_cutover_executions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_cutover_executions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_cutover_executions" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_cutover_executions" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "accounting_stock_cutover_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_stock_cutover_steps" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_stock_cutover_steps" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "accounting_stock_cutover_steps" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
