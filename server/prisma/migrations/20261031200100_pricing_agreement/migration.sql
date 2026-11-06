-- MVP v1.57 §11, §12 (feature 057, pricing agreement; owner decisions 2026-10-30 #3, #11, #12): additive, NO data step - every plan that
-- exists stays per session with no agreement row (owner decision #11: nothing is re-priced). Rollback: prisma/rollback/20261031200100_pricing_agreement.sql.
CREATE TYPE "PlanPricingMode" AS ENUM ('per_session', 'fixed_plan');
CREATE TYPE "PlanBillingSchedule" AS ENUM ('full', 'by_phase');

ALTER TABLE "treatment_plans" ADD COLUMN "pricing_mode" "PlanPricingMode" NOT NULL DEFAULT 'per_session';

CREATE TABLE "plan_agreements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "treatment_plan_id" UUID NOT NULL,
    "version" SMALLINT NOT NULL,
    "pricing_mode" "PlanPricingMode" NOT NULL,
    "agreed_total" DECIMAL(13,3) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "billing_schedule" "PlanBillingSchedule",
    "phase_amounts" JSONB,
    "vat_snapshot" JSONB NOT NULL,
    "accepted_by" UUID,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "superseded_at" TIMESTAMP(3),

    CONSTRAINT "plan_agreements_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "plan_agreements_treatment_plan_id_version_key" ON "plan_agreements"("treatment_plan_id", "version");
CREATE INDEX "plan_agreements_organization_id_idx" ON "plan_agreements"("organization_id");
ALTER TABLE "plan_agreements" ADD CONSTRAINT "plan_agreements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "plan_agreements" ADD CONSTRAINT "plan_agreements_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "plan_agreements" ADD CONSTRAINT "plan_agreements_accepted_by_fkey" FOREIGN KEY ("accepted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written checks (the service checks the same; these keep a bad write out whatever writes it).
ALTER TABLE "plan_agreements" ADD CONSTRAINT "plan_agreements_agreed_total_check" CHECK ("agreed_total" >= 0);
ALTER TABLE "plan_agreements" ADD CONSTRAINT "plan_agreements_version_check" CHECK ("version" >= 1);
-- A fixed agreement has a billing schedule, a per-session one has none; phase amounts exist only for a by-phase schedule.
ALTER TABLE "plan_agreements" ADD CONSTRAINT "plan_agreements_schedule_check" CHECK (("pricing_mode" = 'fixed_plan') = ("billing_schedule" IS NOT NULL));
ALTER TABLE "plan_agreements" ADD CONSTRAINT "plan_agreements_phase_amounts_check" CHECK (("billing_schedule" = 'by_phase') = ("phase_amounts" IS NOT NULL));

ALTER TABLE "invoice_items" ADD COLUMN "plan_agreement_id" UUID;
ALTER TABLE "invoice_items" ADD COLUMN "treatment_phase_id" UUID;
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_plan_agreement_id_fkey" FOREIGN KEY ("plan_agreement_id") REFERENCES "plan_agreements"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_treatment_phase_id_fkey" FOREIGN KEY ("treatment_phase_id") REFERENCES "treatment_phases"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "invoice_items_plan_agreement_id_idx" ON "invoice_items"("plan_agreement_id");
CREATE INDEX "invoice_items_treatment_phase_id_idx" ON "invoice_items"("treatment_phase_id");

-- Row-level security: every agreement belongs to one organisation.
ALTER TABLE "plan_agreements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "plan_agreements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "plan_agreements" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
