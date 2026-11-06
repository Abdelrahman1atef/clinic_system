-- Rolls back 20261101200000_insurer_payment_reversal. SAFE ONLY WHILE NO PAYMENT IS REVERSED: afterwards the reversed payments would count
-- as received again. The columns are dropped.
ALTER TABLE "insurer_payments" DROP CONSTRAINT IF EXISTS "insurer_payments_reversal_check";
ALTER TABLE "insurer_payments" DROP CONSTRAINT IF EXISTS "insurer_payments_reversed_by_fkey";
-- C1-08: a foreign-key column carries its parent-tenant guard (a trigger that depends on the column), which goes before the column does.
-- (one line: the migration tests split a rollback file into statements at a semicolon that ends a line)
DO $guards$ BEGIN IF to_regprocedure('public.drop_parent_tenant_guards(text,text)') IS NOT NULL THEN PERFORM public.drop_parent_tenant_guards('insurer_payments', 'reversed_by'); END IF; END $guards$;
ALTER TABLE "insurer_payments" DROP COLUMN IF EXISTS "reversal_reason";
ALTER TABLE "insurer_payments" DROP COLUMN IF EXISTS "reversed_by";
ALTER TABLE "insurer_payments" DROP COLUMN IF EXISTS "reversed_at";
