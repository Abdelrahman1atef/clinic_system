-- 066 (MVP v1.65 §12 rule 49): auditable post-payment settlement, discount decisions and applications.
-- Additive: existing credit notes and payments retain null settlement links.
-- Rollback: prisma/rollback/20261122110000_invoice_settlements.sql (only before recording settlement activity).
-- CreateEnum
CREATE TYPE "InvoiceSettlementSource" AS ENUM ('existing_credit', 'post_payment_discount', 'procedure_return');

-- CreateEnum
CREATE TYPE "InvoiceDiscountRequestStatus" AS ENUM ('requested', 'approved', 'declined', 'withdrawn');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "settlement_id" UUID;

-- AlterTable
ALTER TABLE "credit_notes" ADD COLUMN     "settlement_id" UUID;

-- CreateTable
CREATE TABLE "invoice_settlements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "return_request_id" UUID,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "source" "InvoiceSettlementSource" NOT NULL,
    "disposition" JSONB NOT NULL,
    "amount" DECIMAL(13,3) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_discount_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "discount_type" "DiscountType" NOT NULL,
    "discount_value" DECIMAL(13,3) NOT NULL,
    "patient_amount" DECIMAL(13,3) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "InvoiceDiscountRequestStatus" NOT NULL DEFAULT 'requested',
    "decided_by" UUID,
    "decision_reason" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_discount_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_credit_applications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "source_invoice_id" UUID NOT NULL,
    "target_invoice_id" UUID NOT NULL,
    "source_branch_id" UUID NOT NULL,
    "target_branch_id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "amount" DECIMAL(13,3) NOT NULL,
    "applied_date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_credit_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_settlements_return_request_id_key" ON "invoice_settlements"("return_request_id");

-- CreateIndex
CREATE INDEX "invoice_settlements_organization_id_invoice_id_idx" ON "invoice_settlements"("organization_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_settlements_org_actor_key" ON "invoice_settlements"("organization_id", "actor_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_discount_requests_settlement_id_key" ON "invoice_discount_requests"("settlement_id");

-- CreateIndex
CREATE INDEX "invoice_discount_requests_org_branch_status_idx" ON "invoice_discount_requests"("organization_id", "branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "invoice_discount_requests_org_requester_idx" ON "invoice_discount_requests"("organization_id", "requested_by", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "patient_credit_applications_settlement_id_key" ON "patient_credit_applications"("settlement_id");

-- CreateIndex
CREATE INDEX "patient_credit_applications_organization_id_source_invoice__idx" ON "patient_credit_applications"("organization_id", "source_invoice_id");

-- CreateIndex
CREATE INDEX "patient_credit_applications_organization_id_target_invoice__idx" ON "patient_credit_applications"("organization_id", "target_invoice_id");

-- CreateIndex
CREATE INDEX "payments_settlement_id_idx" ON "payments"("settlement_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_settlement_id_key" ON "credit_notes"("settlement_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "invoice_settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "invoice_settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_settlements" ADD CONSTRAINT "invoice_settlements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_settlements" ADD CONSTRAINT "invoice_settlements_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_settlements" ADD CONSTRAINT "invoice_settlements_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_settlements" ADD CONSTRAINT "invoice_settlements_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_settlements" ADD CONSTRAINT "invoice_settlements_return_request_id_fkey" FOREIGN KEY ("return_request_id") REFERENCES "procedure_return_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_discount_requests" ADD CONSTRAINT "invoice_discount_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_discount_requests" ADD CONSTRAINT "invoice_discount_requests_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_discount_requests" ADD CONSTRAINT "invoice_discount_requests_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_discount_requests" ADD CONSTRAINT "invoice_discount_requests_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "invoice_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_discount_requests" ADD CONSTRAINT "invoice_discount_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_discount_requests" ADD CONSTRAINT "invoice_discount_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_credit_applications" ADD CONSTRAINT "patient_credit_applications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_credit_applications" ADD CONSTRAINT "patient_credit_applications_source_invoice_id_fkey" FOREIGN KEY ("source_invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_credit_applications" ADD CONSTRAINT "patient_credit_applications_target_invoice_id_fkey" FOREIGN KEY ("target_invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_credit_applications" ADD CONSTRAINT "patient_credit_applications_source_branch_id_fkey" FOREIGN KEY ("source_branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_credit_applications" ADD CONSTRAINT "patient_credit_applications_target_branch_id_fkey" FOREIGN KEY ("target_branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_credit_applications" ADD CONSTRAINT "patient_credit_applications_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "invoice_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_credit_applications" ADD CONSTRAINT "patient_credit_applications_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice_settlements"
  ADD CONSTRAINT "invoice_settlements_amount_check" CHECK ("amount" >= 0);
ALTER TABLE "invoice_discount_requests"
  ADD CONSTRAINT "invoice_discount_requests_amount_check" CHECK ("discount_value" > 0 AND "patient_amount" > 0),
  ADD CONSTRAINT "invoice_discount_requests_approval_check"
    CHECK ("status" <> 'approved' OR ("decided_by" IS NOT NULL AND "decided_by" <> "requested_by"));
ALTER TABLE "patient_credit_applications"
  ADD CONSTRAINT "patient_credit_applications_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "patient_credit_applications_invoice_check" CHECK ("source_invoice_id" <> "target_invoice_id");

ALTER TABLE "invoice_settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_settlements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "invoice_settlements" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "invoice_settlements" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "invoice_discount_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_discount_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "invoice_discount_requests" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "invoice_discount_requests" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "patient_credit_applications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_credit_applications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "patient_credit_applications" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "patient_credit_applications" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();

