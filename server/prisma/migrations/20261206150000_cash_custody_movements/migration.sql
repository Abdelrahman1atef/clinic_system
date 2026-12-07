-- Feature 078 FR-09: immutable physical cash custody records, independent from editable/reviewable cash-count state.
CREATE TYPE "CashCustodyMovementKind" AS ENUM ('handover_to_safe', 'disbursement', 'correction');

CREATE TABLE "cash_custody_movements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
  "branch_id" UUID NOT NULL,
  "cashier_id" UUID NOT NULL,
  "recorded_by" UUID NOT NULL,
  "kind" "CashCustodyMovementKind" NOT NULL,
  "amount" DECIMAL(13,3) NOT NULL,
  "cash_count_id" UUID,
  "reverses_id" UUID,
  "idempotency_key" VARCHAR(120) NOT NULL,
  "reason" VARCHAR(300) NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cash_custody_movements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cash_custody_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "cash_custody_reason_check" CHECK (char_length("reason") BETWEEN 3 AND 300),
  CONSTRAINT "cash_custody_link_check" CHECK (
    ("kind" = 'handover_to_safe' AND "cash_count_id" IS NOT NULL AND "reverses_id" IS NULL)
    OR ("kind" = 'disbursement' AND "cash_count_id" IS NULL AND "reverses_id" IS NULL)
    OR ("kind" = 'correction' AND "cash_count_id" IS NULL AND "reverses_id" IS NOT NULL)
  ),
  CONSTRAINT "cash_custody_movements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_custody_movements_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_custody_movements_cashier_id_fkey" FOREIGN KEY ("cashier_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_custody_movements_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_custody_movements_cash_count_id_fkey" FOREIGN KEY ("cash_count_id") REFERENCES "cash_counts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "cash_custody_movements_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "cash_custody_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "cash_custody_movements_org_idempotency_key" ON "cash_custody_movements"("organization_id", "idempotency_key");
CREATE UNIQUE INDEX "cash_custody_movements_org_cash_count_key" ON "cash_custody_movements"("organization_id", "cash_count_id") WHERE "cash_count_id" IS NOT NULL;
CREATE UNIQUE INDEX "cash_custody_movements_org_reversal_key" ON "cash_custody_movements"("organization_id", "reverses_id") WHERE "reverses_id" IS NOT NULL;
CREATE INDEX "cash_custody_movements_org_branch_cashier_recorded_idx" ON "cash_custody_movements"("organization_id", "branch_id", "cashier_id", "recorded_at");

ALTER TABLE "cash_custody_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_custody_movements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "cash_custody_movements" FOR ALL
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "cash_custody_movements" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();
