-- Rollback of 20261105100000_einvoice_print_snapshots (063 hardening). Safe at any time: the snapshots are copies of what the signed XML (or the Phase 1 QR) says;
-- after it, prints fall back to what the earlier build drew.
ALTER TABLE "credit_notes" DROP COLUMN IF EXISTS "einvoice_qr", DROP COLUMN IF EXISTS "einvoice_seller";
ALTER TABLE "invoices" DROP COLUMN IF EXISTS "einvoice_qr", DROP COLUMN IF EXISTS "einvoice_seller";
ALTER TABLE "einvoice_documents" DROP COLUMN IF EXISTS "print";

CREATE OR REPLACE FUNCTION einvoice_documents_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW."unit_id" IS DISTINCT FROM OLD."unit_id" OR NEW."invoice_id" IS DISTINCT FROM OLD."invoice_id" OR NEW."credit_note_id" IS DISTINCT FROM OLD."credit_note_id"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."buyer_kind" IS DISTINCT FROM OLD."buyer_kind" OR NEW."doc_type" IS DISTINCT FROM OLD."doc_type"
     OR NEW."uuid" IS DISTINCT FROM OLD."uuid" OR NEW."icv" IS DISTINCT FROM OLD."icv" OR NEW."pih" IS DISTINCT FROM OLD."pih" OR NEW."hash" IS DISTINCT FROM OLD."hash"
     OR NEW."xml" IS DISTINCT FROM OLD."xml" OR NEW."qr" IS DISTINCT FROM OLD."qr" OR NEW."total" IS DISTINCT FROM OLD."total" OR NEW."vat_total" IS DISTINCT FROM OLD."vat_total"
     OR NEW."issued_at" IS DISTINCT FROM OLD."issued_at" OR NEW."first_pending_at" IS DISTINCT FROM OLD."first_pending_at" OR NEW."environment" IS DISTINCT FROM OLD."environment"
     OR NEW."seller" IS DISTINCT FROM OLD."seller" THEN
    RAISE EXCEPTION 'einvoice_documents: the generated content of a document is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
