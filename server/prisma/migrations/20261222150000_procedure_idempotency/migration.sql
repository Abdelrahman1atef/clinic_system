-- 079 #146 (T127, §6.4): a visit's procedure that lands but whose answer never arrives must not bill twice.
--
-- The person sees an error and retries; without a key the retry is a second billable line for the same work. This is the same shape
-- `payments` already uses (20261101100000_payment_idempotency): the key lives on the row itself, in a tenant table under row-level
-- security, rather than in `idempotency_records` - that table is exempt from RLS for a gateway payload, and a clinical write is tenant
-- data (tests/architecture/idempotency-callers.test.ts holds that exemption to one caller).
--
-- Additive, NO data step. Rollback: prisma/rollback/20261222150000_procedure_idempotency.sql.
ALTER TABLE "procedures" ADD COLUMN "idempotency_key" VARCHAR(128);
ALTER TABLE "procedures" ADD COLUMN "idempotency_hash" VARCHAR(64);

-- A key is unique per organisation. NULLs are distinct in Postgres, so every procedure recorded without a key - every one from an
-- older client or a script - is free to repeat, which is exactly today's behaviour.
CREATE UNIQUE INDEX "procedures_organization_id_idempotency_key_key" ON "procedures"("organization_id", "idempotency_key");
