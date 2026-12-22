-- Rolls back 20261222160000_diagnosis_idempotency: the keys are dropped (a replay can no longer be recognised; recorded findings stay).
DROP INDEX IF EXISTS "diagnoses_organization_id_idempotency_key_key";
ALTER TABLE "diagnoses" DROP COLUMN IF EXISTS "idempotency_hash";
ALTER TABLE "diagnoses" DROP COLUMN IF EXISTS "idempotency_key";
