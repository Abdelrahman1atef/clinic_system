-- 079 #146 (T127, §6.4): a finding recorded from a request whose answer never arrived must not be recorded twice.
--
-- Same shape as the procedure's key (20261222150000_procedure_idempotency) and as `payments`: the key lives on the row, in a tenant
-- table under row-level security, never in the RLS-exempt `idempotency_records`. Additive, NO data step.
-- Rollback: prisma/rollback/20261222160000_diagnosis_idempotency.sql.
ALTER TABLE "diagnoses" ADD COLUMN "idempotency_key" VARCHAR(128);
ALTER TABLE "diagnoses" ADD COLUMN "idempotency_hash" VARCHAR(64);

-- A key is unique per organisation; NULLs are distinct, so a caller that sends no key repeats freely, as before.
CREATE UNIQUE INDEX "diagnoses_organization_id_idempotency_key_key" ON "diagnoses"("organization_id", "idempotency_key");
