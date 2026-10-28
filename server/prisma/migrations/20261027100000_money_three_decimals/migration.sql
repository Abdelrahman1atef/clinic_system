-- 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): clinic money in the currency's own minor digits — three for
-- KWD, BHD, OMR and JOD (fils / baisa), two for SAR and the others (applied by the application). Every clinic money column
-- widens to numeric(13,3): the stored values do not change (12.50 reads 12.500), the integer part keeps its range.
-- rollback-safe: widening only — an older release reads the same values and formats them with two decimals.
-- Platform (SaaS) billing columns stay numeric(12,2) (SAR).

ALTER TABLE "organizations"
  ALTER COLUMN "default_new_consultation_fee" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "default_follow_up_fee" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "users"
  ALTER COLUMN "new_consultation_fee" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "follow_up_fee" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "services"
  ALTER COLUMN "default_price" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "procedures"
  ALTER COLUMN "unit_price" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "discount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "total_price" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "treatment_plans"
  ALTER COLUMN "total_estimated" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "total_discount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "total_final" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "planned_procedures"
  ALTER COLUMN "estimated_price" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "discount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "final_price" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "invoices"
  ALTER COLUMN "discount_amount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "subtotal" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "tax_amount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "total" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "patient_total" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "insurer_total" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "patient_paid" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "insurer_paid" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "credit_patient" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "credit_insurer" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "patient_balance" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "insurer_balance" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "paid_amount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "balance" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "invoice_items"
  ALTER COLUMN "unit_price" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "discount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "total" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "patient_share" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "insurer_share" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "patient_tax" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "insurer_tax" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "payments"
  ALTER COLUMN "amount" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "credit_notes"
  ALTER COLUMN "patient_amount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "insurer_amount" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "patient_tax" SET DATA TYPE NUMERIC(13,3),
  ALTER COLUMN "insurer_tax" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "insurer_payments"
  ALTER COLUMN "amount" SET DATA TYPE NUMERIC(13,3);

ALTER TABLE "insurer_payment_allocations"
  ALTER COLUMN "amount" SET DATA TYPE NUMERIC(13,3);
