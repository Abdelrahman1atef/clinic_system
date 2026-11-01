-- Rolls back 20261101100000_payment_idempotency: the keys are dropped (a replay can no longer be recognised; recorded payments stay).
DROP INDEX IF EXISTS "payments_organization_id_idempotency_key_key";
ALTER TABLE "payments" DROP COLUMN IF EXISTS "idempotency_hash";
ALTER TABLE "payments" DROP COLUMN IF EXISTS "idempotency_key";
