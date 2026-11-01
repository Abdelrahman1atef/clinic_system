-- Rolls back 20261101200000_insurer_payment_reversal. SAFE ONLY WHILE NO PAYMENT IS REVERSED: afterwards the reversed payments would count
-- as received again. The columns are dropped.
ALTER TABLE "insurer_payments" DROP CONSTRAINT IF EXISTS "insurer_payments_reversal_check";
ALTER TABLE "insurer_payments" DROP CONSTRAINT IF EXISTS "insurer_payments_reversed_by_fkey";
ALTER TABLE "insurer_payments" DROP COLUMN IF EXISTS "reversal_reason";
ALTER TABLE "insurer_payments" DROP COLUMN IF EXISTS "reversed_by";
ALTER TABLE "insurer_payments" DROP COLUMN IF EXISTS "reversed_at";
