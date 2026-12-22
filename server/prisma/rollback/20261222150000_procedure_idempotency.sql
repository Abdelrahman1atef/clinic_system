-- Rolls back 20261222150000_procedure_idempotency: the keys are dropped (a replay can no longer be recognised; recorded procedures stay).
DROP INDEX IF EXISTS "procedures_organization_id_idempotency_key_key";
ALTER TABLE "procedures" DROP COLUMN IF EXISTS "idempotency_hash";
ALTER TABLE "procedures" DROP COLUMN IF EXISTS "idempotency_key";
