-- Audit C5-17 (owner decision D15): an insurer payment is reversed, never deleted - a reason, the allocations returned to their
-- invoices, audited. Additive, NO data step. Rollback: prisma/rollback/20261101200000_insurer_payment_reversal.sql.
ALTER TABLE "insurer_payments" ADD COLUMN "reversed_at" TIMESTAMP(3);
ALTER TABLE "insurer_payments" ADD COLUMN "reversed_by" UUID;
ALTER TABLE "insurer_payments" ADD COLUMN "reversal_reason" TEXT;

ALTER TABLE "insurer_payments" ADD CONSTRAINT "insurer_payments_reversed_by_fkey" FOREIGN KEY ("reversed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "insurer_payments" ADD CONSTRAINT "insurer_payments_reversal_check" CHECK (("reversed_at" IS NULL AND "reversed_by" IS NULL AND "reversal_reason" IS NULL) OR ("reversed_at" IS NOT NULL AND "reversal_reason" IS NOT NULL));
