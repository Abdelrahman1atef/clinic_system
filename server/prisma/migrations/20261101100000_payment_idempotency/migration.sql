-- Audit FIN-13 (owner decision D6): a patient payment carries the Idempotency-Key of its request, so a re-submitted request (a lost
-- answer, two tabs) replays the first payment instead of recording a second one. Additive, NO data step. Rollback:
-- prisma/rollback/20261101100000_payment_idempotency.sql.
ALTER TABLE "payments" ADD COLUMN "idempotency_key" VARCHAR(128);
ALTER TABLE "payments" ADD COLUMN "idempotency_hash" VARCHAR(64);

-- A key is unique per organisation (NULLs are distinct: payments without a key never clash).
CREATE UNIQUE INDEX "payments_organization_id_idempotency_key_key" ON "payments"("organization_id", "idempotency_key");
