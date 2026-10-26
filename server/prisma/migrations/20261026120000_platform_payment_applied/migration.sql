-- 044 (MVP v1.42 rule B5; audit 2026-10-25 FIN-01): which payment paid a platform invoice. A payment the gateway confirmed
-- that is not the one recorded here was never applied (a stop between the charge and the invoice): the next attempt, the
-- Owner's *Pay now*, a callback's redelivery or the billing run applies it — or gives it back — instead of charging again.
-- Additive (a nullable column and an index). Invoices already paid get their payment: a kept one before a refunded one
-- (a refunded payment is usually a duplicate given back), the earliest first.
ALTER TABLE "platform_invoices" ADD COLUMN "paid_by_payment_id" UUID;

UPDATE "platform_invoices" AS i SET "paid_by_payment_id" = p."id"
FROM (
  SELECT DISTINCT ON ("invoice_id") "id", "invoice_id"
  FROM "platform_payments"
  WHERE "status" IN ('succeeded', 'partially_refunded', 'refunded')
  ORDER BY "invoice_id", ("status" = 'refunded'), "created_at"
) AS p
WHERE i."id" = p."invoice_id" AND i."status" = 'paid' AND i."paid_by_payment_id" IS NULL;

-- The billing run's search for confirmed payments not applied (044).
CREATE INDEX "platform_payments_status_received_at_idx" ON "platform_payments"("status", "received_at");
