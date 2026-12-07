-- Rollback-safe: new expiry columns are backfilled from request creation and can be retained or dropped on rollback.
ALTER TABLE "procedure_return_requests" ADD COLUMN "expires_at" TIMESTAMPTZ;
UPDATE "procedure_return_requests" SET "expires_at" = "created_at" + INTERVAL '24 hours';
ALTER TABLE "procedure_return_requests" ALTER COLUMN "expires_at" SET DEFAULT (CURRENT_TIMESTAMP + INTERVAL '24 hours');
ALTER TABLE "procedure_return_requests" ALTER COLUMN "expires_at" SET NOT NULL;

ALTER TABLE "invoice_discount_requests" ADD COLUMN "expires_at" TIMESTAMPTZ;
UPDATE "invoice_discount_requests" SET "expires_at" = "created_at" + INTERVAL '24 hours';
ALTER TABLE "invoice_discount_requests" ALTER COLUMN "expires_at" SET DEFAULT (CURRENT_TIMESTAMP + INTERVAL '24 hours');
ALTER TABLE "invoice_discount_requests" ALTER COLUMN "expires_at" SET NOT NULL;

UPDATE "procedure_return_requests" SET "status" = 'expired' WHERE "status" = 'requested' AND "expires_at" <= CURRENT_TIMESTAMP;
UPDATE "invoice_discount_requests" SET "status" = 'expired' WHERE "status" = 'requested' AND "expires_at" <= CURRENT_TIMESTAMP;