-- rollback-safe: The decision enum and nullable credit-note link are additive; existing adjudication rows remain valid and prior code never writes the new decision or link.
ALTER TYPE "InsurerAdjudicationDecision" ADD VALUE 'reprice_service';
ALTER TABLE "insurer_adjudications" ADD COLUMN "credit_note_id" UUID;
CREATE UNIQUE INDEX "insurer_adjudications_credit_note_key" ON "insurer_adjudications"("credit_note_id");
ALTER TABLE "insurer_adjudications" ADD CONSTRAINT "insurer_adjudications_credit_note_fkey"
  FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE OR REPLACE FUNCTION accounting_guard_insurer_adjudication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Insurer adjudications are immutable' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Invalid insurer adjudication invoice ownership' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.actor_id AND u.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Invalid insurer adjudication actor ownership' USING ERRCODE = '23514'; END IF;
  IF NEW.credit_note_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM credit_notes c WHERE c.id = NEW.credit_note_id AND c.organization_id = NEW.organization_id AND c.invoice_id = NEW.invoice_id
  ) THEN RAISE EXCEPTION 'Invalid insurer adjudication credit note ownership' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
