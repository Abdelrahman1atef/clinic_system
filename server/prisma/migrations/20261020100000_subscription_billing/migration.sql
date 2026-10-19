-- 032 (MVP v1.27 §25 part 3): subscriptions, saved card references, platform invoices, credit notes, payments,
-- gateway events, revenue movements, platform counters and the ZATCA chain.
-- rollback-safe: additive tables and enums only

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('incomplete', 'active', 'past_due', 'unpaid', 'canceled');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('monthly', 'yearly');

-- CreateEnum
CREATE TYPE "BillingMethod" AS ENUM ('card', 'bank_transfer');

-- CreateEnum
CREATE TYPE "PlatformInvoiceStatus" AS ENUM ('draft', 'issued', 'paid', 'void');

-- CreateEnum
CREATE TYPE "PlatformInvoiceKind" AS ENUM ('subscription', 'proration', 'manual');

-- CreateEnum
CREATE TYPE "EInvoiceType" AS ENUM ('standard', 'simplified');

-- CreateEnum
CREATE TYPE "EInvoiceStatus" AS ENUM ('pending', 'cleared', 'reported', 'rejected');

-- CreateEnum
CREATE TYPE "PlatformPaymentStatus" AS ENUM ('pending', 'succeeded', 'failed', 'refunded', 'partially_refunded', 'canceled');

-- CreateEnum
CREATE TYPE "DeclineKind" AS ENUM ('soft', 'hard');

-- CreateEnum
CREATE TYPE "RevenueMovementKind" AS ENUM ('new', 'expansion', 'contraction', 'churn', 'reactivation');


-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "cycle" "BillingCycle" NOT NULL,
    "method" "BillingMethod" NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'incomplete',
    "current_period_start" TIMESTAMP(3),
    "current_period_end" TIMESTAMP(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "canceled_at" TIMESTAMP(3),
    "scheduled_plan_id" UUID,
    "scheduled_cycle" "BillingCycle",
    "past_due_since" TIMESTAMP(3),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMP(3),
    "hard_declined" BOOLEAN NOT NULL DEFAULT false,
    "payment_method_id" UUID,
    "first_paid_at" TIMESTAMP(3),
    "created_by_user_id" UUID,
    "created_by_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "from_status" "SubscriptionStatus",
    "to_status" "SubscriptionStatus",
    "data" JSONB NOT NULL DEFAULT '{}',
    "actor" VARCHAR(20) NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_payment_methods" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "provider" VARCHAR(30) NOT NULL,
    "token_sealed" TEXT NOT NULL,
    "brand" VARCHAR(20) NOT NULL,
    "last4" CHAR(4) NOT NULL,
    "exp_month" INTEGER NOT NULL,
    "exp_year" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "expiry_notices" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_invoices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subscription_id" UUID,
    "number" VARCHAR(20),
    "kind" "PlatformInvoiceKind" NOT NULL,
    "status" "PlatformInvoiceStatus" NOT NULL DEFAULT 'draft',
    "issue_date" TIMESTAMP(3),
    "due_date" TIMESTAMP(3),
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "subtotal" DECIMAL(12,2) NOT NULL,
    "vat_rate" DECIMAL(5,2) NOT NULL,
    "vat_amount" DECIMAL(12,2) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "amount_paid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'SAR',
    "seller" JSONB NOT NULL DEFAULT '{}',
    "buyer" JSONB NOT NULL DEFAULT '{}',
    "einvoice_type" "EInvoiceType",
    "einvoice_status" "EInvoiceStatus",
    "einvoice_uuid" UUID,
    "einvoice_icv" BIGINT,
    "einvoice_pih" TEXT,
    "einvoice_hash" TEXT,
    "einvoice_qr" TEXT,
    "einvoice_message" TEXT,
    "einvoice_submitted_at" TIMESTAMP(3),
    "einvoice_reported_at" TIMESTAMP(3),
    "void_reason" VARCHAR(300),
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_invoice_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "description_ar" VARCHAR(200) NOT NULL,
    "plan_id" UUID,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "quantity" DECIMAL(10,4) NOT NULL DEFAULT 1,
    "unit_amount" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "platform_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_credit_notes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "vat_amount" DECIMAL(12,2) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "payment_id" UUID,
    "einvoice_type" "EInvoiceType",
    "einvoice_status" "EInvoiceStatus",
    "einvoice_uuid" UUID,
    "einvoice_icv" BIGINT,
    "einvoice_pih" TEXT,
    "einvoice_hash" TEXT,
    "einvoice_qr" TEXT,
    "einvoice_message" TEXT,
    "einvoice_submitted_at" TIMESTAMP(3),
    "einvoice_reported_at" TIMESTAMP(3),
    "created_by_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "BillingMethod" NOT NULL,
    "status" "PlatformPaymentStatus" NOT NULL DEFAULT 'pending',
    "provider" VARCHAR(30),
    "provider_payment_id" VARCHAR(100),
    "checkout_session" VARCHAR(80),
    "save_card" BOOLEAN NOT NULL DEFAULT false,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "decline_code" VARCHAR(40),
    "decline_kind" "DeclineKind",
    "transfer_reference" VARCHAR(100),
    "refunded_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "received_at" TIMESTAMP(3),
    "created_by_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gateway_events" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(30) NOT NULL,
    "event_id" VARCHAR(120) NOT NULL,
    "type" VARCHAR(60) NOT NULL,
    "signature_valid" BOOLEAN NOT NULL,
    "payload_digest" VARCHAR(64) NOT NULL,
    "outcome" VARCHAR(20) NOT NULL,
    "error" VARCHAR(300),
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "gateway_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "revenue_movements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "month" DATE NOT NULL,
    "kind" "RevenueMovementKind" NOT NULL,
    "plan_id" UUID NOT NULL,
    "mrr_before" DECIMAL(12,2) NOT NULL,
    "mrr_after" DECIMAL(12,2) NOT NULL,
    "invoice_id" UUID,

    CONSTRAINT "revenue_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_counters" (
    "name" VARCHAR(40) NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "platform_counters_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "einvoice_chain" (
    "id" SMALLINT NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "last_hash" TEXT NOT NULL,

    CONSTRAINT "einvoice_chain_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subscriptions_organization_id_idx" ON "subscriptions"("organization_id");

-- CreateIndex
CREATE INDEX "subscriptions_status_current_period_end_idx" ON "subscriptions"("status", "current_period_end");

-- CreateIndex
CREATE INDEX "subscriptions_status_next_retry_at_idx" ON "subscriptions"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "subscription_events_subscription_id_created_at_idx" ON "subscription_events"("subscription_id", "created_at");

-- CreateIndex
CREATE INDEX "saved_payment_methods_organization_id_status_idx" ON "saved_payment_methods"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_number_key" ON "platform_invoices"("number");

-- CreateIndex
CREATE INDEX "platform_invoices_organization_id_created_at_idx" ON "platform_invoices"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "platform_invoices_status_due_date_idx" ON "platform_invoices"("status", "due_date");

-- CreateIndex
CREATE INDEX "platform_invoices_einvoice_status_idx" ON "platform_invoices"("einvoice_status");

-- CreateIndex
CREATE INDEX "platform_invoice_lines_invoice_id_idx" ON "platform_invoice_lines"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_credit_notes_number_key" ON "platform_credit_notes"("number");

-- CreateIndex
CREATE INDEX "platform_credit_notes_invoice_id_idx" ON "platform_credit_notes"("invoice_id");

-- CreateIndex
CREATE INDEX "platform_credit_notes_einvoice_status_idx" ON "platform_credit_notes"("einvoice_status");

-- CreateIndex
CREATE UNIQUE INDEX "platform_payments_provider_payment_id_key" ON "platform_payments"("provider_payment_id");

-- CreateIndex
CREATE INDEX "platform_payments_invoice_id_idx" ON "platform_payments"("invoice_id");

-- CreateIndex
CREATE INDEX "platform_payments_organization_id_created_at_idx" ON "platform_payments"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "gateway_events_provider_event_id_key" ON "gateway_events"("provider", "event_id");

-- CreateIndex
CREATE INDEX "revenue_movements_month_idx" ON "revenue_movements"("month");

-- CreateIndex
CREATE INDEX "revenue_movements_subscription_id_occurred_at_idx" ON "revenue_movements"("subscription_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_scheduled_plan_id_fkey" FOREIGN KEY ("scheduled_plan_id") REFERENCES "plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "saved_payment_methods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_payment_methods" ADD CONSTRAINT "saved_payment_methods_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoice_lines" ADD CONSTRAINT "platform_invoice_lines_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoice_lines" ADD CONSTRAINT "platform_invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "platform_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "platform_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_payments" ADD CONSTRAINT "platform_payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "platform_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "revenue_movements" ADD CONSTRAINT "revenue_movements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "revenue_movements" ADD CONSTRAINT "revenue_movements_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "revenue_movements" ADD CONSTRAINT "revenue_movements_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "platform_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One live subscription per clinic (rule B2: a canceled row stays as history).
CREATE UNIQUE INDEX "subscriptions_one_live_per_organization" ON "subscriptions"("organization_id") WHERE "status" <> 'canceled';

-- The ZATCA chain starts at counter 0 with the initial previous-invoice hash (base64 SHA-256 of "0", rule B16).
INSERT INTO "einvoice_chain" ("id", "counter", "last_hash")
VALUES (1, 0, 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==')
ON CONFLICT ("id") DO NOTHING;

-- Row-level security on the clinic-owned billing tables (028); gateway_events, platform_counters and einvoice_chain are
-- platform-level (exempt). The console and the billing run read across clinics through the audited bypass role.
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscriptions" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "subscription_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscription_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscription_events" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "saved_payment_methods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "saved_payment_methods" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "saved_payment_methods" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "platform_invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "platform_invoices" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "platform_invoice_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_invoice_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "platform_invoice_lines" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "platform_credit_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_credit_notes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "platform_credit_notes" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "platform_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "platform_payments" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "revenue_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "revenue_movements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "revenue_movements" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
