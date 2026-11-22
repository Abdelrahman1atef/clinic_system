-- Use only before the first settlement or discount request exists.
DO $guards$ BEGIN IF to_regprocedure('public.drop_parent_tenant_guards(text,text)') IS NOT NULL THEN PERFORM public.drop_parent_tenant_guards('credit_notes', 'settlement_id'); PERFORM public.drop_parent_tenant_guards('payments', 'settlement_id'); END IF; END $guards$;
ALTER TABLE "credit_notes" DROP COLUMN "settlement_id";
ALTER TABLE "payments" DROP COLUMN "settlement_id";
DROP TABLE "patient_credit_applications";
DROP TABLE "invoice_discount_requests";
DROP TABLE "invoice_settlements";
DROP TYPE "InvoiceDiscountRequestStatus";
DROP TYPE "InvoiceSettlementSource";
SELECT public.ensure_parent_tenant_guards();
