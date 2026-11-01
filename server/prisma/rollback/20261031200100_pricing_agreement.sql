-- MVP v1.57 rollback of 20261031200100_pricing_agreement (docs/operations/release-rollback.md). Run as the database owner with psql
-- (`psql -v ON_ERROR_STOP=1 -1 -f ...`). SAFE ONLY BEFORE THE FIRST `plan_agreement` INVOICE LINE: afterwards the lines would lose their agreement and
-- phase. The enum value `plan_agreement` stays (an enum value cannot be dropped) and is simply unused.
DROP INDEX IF EXISTS "invoice_items_treatment_phase_id_idx";
DROP INDEX IF EXISTS "invoice_items_plan_agreement_id_idx";
ALTER TABLE "invoice_items" DROP CONSTRAINT IF EXISTS "invoice_items_treatment_phase_id_fkey";
ALTER TABLE "invoice_items" DROP CONSTRAINT IF EXISTS "invoice_items_plan_agreement_id_fkey";
ALTER TABLE "invoice_items" DROP COLUMN IF EXISTS "treatment_phase_id";
ALTER TABLE "invoice_items" DROP COLUMN IF EXISTS "plan_agreement_id";
DROP TABLE IF EXISTS "plan_agreements";
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "pricing_mode";
DROP TYPE IF EXISTS "PlanBillingSchedule";
DROP TYPE IF EXISTS "PlanPricingMode";
