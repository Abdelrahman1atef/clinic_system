-- Use only before the first settlement or discount request exists.
ALTER TABLE "credit_notes" DROP COLUMN "settlement_id";
ALTER TABLE "payments" DROP COLUMN "settlement_id";
DROP TABLE "patient_credit_applications";
DROP TABLE "invoice_discount_requests";
DROP TABLE "invoice_settlements";
DROP TYPE "InvoiceDiscountRequestStatus";
DROP TYPE "InvoiceSettlementSource";
SELECT public.ensure_parent_tenant_guards();
