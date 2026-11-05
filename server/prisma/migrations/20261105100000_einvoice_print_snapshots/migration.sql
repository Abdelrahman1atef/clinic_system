-- 063 hardening (planner review, T036 / T062 / T063): what an invoice prints is what was signed, fixed at issue.
--  * einvoice_documents.print: the lines, tax subtotals, totals and (for a citizen) the buyer exactly as the signed XML carries them, so the print never recomputes.
--  * invoices / credit_notes: for a Phase 1 document (no signed XML) the seller as named at issue and the basic QR (TLV tags 1-5), so a reprint matches the first print.
-- Additive columns only; nothing is backfilled (no clinic has switched e-invoicing on in production yet).
ALTER TABLE "einvoice_documents" ADD COLUMN "print" JSONB;
ALTER TABLE "invoices" ADD COLUMN "einvoice_seller" JSONB, ADD COLUMN "einvoice_qr" TEXT;
ALTER TABLE "credit_notes" ADD COLUMN "einvoice_seller" JSONB, ADD COLUMN "einvoice_qr" TEXT;

-- The generated content of a document never changes - now including its print snapshot.
CREATE OR REPLACE FUNCTION einvoice_documents_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW."unit_id" IS DISTINCT FROM OLD."unit_id" OR NEW."invoice_id" IS DISTINCT FROM OLD."invoice_id" OR NEW."credit_note_id" IS DISTINCT FROM OLD."credit_note_id"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."buyer_kind" IS DISTINCT FROM OLD."buyer_kind" OR NEW."doc_type" IS DISTINCT FROM OLD."doc_type"
     OR NEW."uuid" IS DISTINCT FROM OLD."uuid" OR NEW."icv" IS DISTINCT FROM OLD."icv" OR NEW."pih" IS DISTINCT FROM OLD."pih" OR NEW."hash" IS DISTINCT FROM OLD."hash"
     OR NEW."xml" IS DISTINCT FROM OLD."xml" OR NEW."qr" IS DISTINCT FROM OLD."qr" OR NEW."total" IS DISTINCT FROM OLD."total" OR NEW."vat_total" IS DISTINCT FROM OLD."vat_total"
     OR NEW."issued_at" IS DISTINCT FROM OLD."issued_at" OR NEW."first_pending_at" IS DISTINCT FROM OLD."first_pending_at" OR NEW."environment" IS DISTINCT FROM OLD."environment"
     OR NEW."seller" IS DISTINCT FROM OLD."seller" OR NEW."print" IS DISTINCT FROM OLD."print" THEN
    RAISE EXCEPTION 'einvoice_documents: the generated content of a document is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
