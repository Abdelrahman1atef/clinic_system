-- 079 WP-07 T130-02 (COMM-11): what a document charged, and the offer revision it came from.
--
-- A price change applies from the renewal that follows it, and an invoice keeps the price it actually charged. The amount is stored in the minor units it
-- was quoted in, with its currency and scale, because a total recomputed later from a plan row - after a reprice, a rounding-rule change or a rate
-- revision - is a different number presented as if it were the original. The revision is nullable: a document issued before this migration has no revision
-- to point at, and a plan with no published revision is still sold at its own price. **Invariant:** null means exactly that one thing; a revision that
-- exists but does not cover the period start is priced at the earliest and recorded.
ALTER TABLE "platform_invoice_lines"
  ADD COLUMN "charged_amount_minor" BIGINT,
  ADD COLUMN "charged_currency" VARCHAR(3),
  ADD COLUMN "charged_minor_digits" INTEGER,
  ADD COLUMN "offer_revision_id" UUID;

ALTER TABLE "platform_credit_notes"
  ADD COLUMN "charged_amount_minor" BIGINT,
  ADD COLUMN "charged_currency" VARCHAR(3),
  ADD COLUMN "charged_minor_digits" INTEGER,
  ADD COLUMN "offer_revision_id" UUID;

-- RESTRICT: a revision a document was issued against is evidence, so it cannot be deleted out from under the document.
ALTER TABLE "platform_invoice_lines"
  ADD CONSTRAINT "platform_invoice_lines_offer_revision_id_fkey"
  FOREIGN KEY ("offer_revision_id") REFERENCES "plan_offer_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_credit_notes"
  ADD CONSTRAINT "platform_credit_notes_offer_revision_id_fkey"
  FOREIGN KEY ("offer_revision_id") REFERENCES "plan_offer_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "platform_invoice_lines_offer_revision_id_idx" ON "platform_invoice_lines"("offer_revision_id");
CREATE INDEX "platform_credit_notes_offer_revision_id_idx" ON "platform_credit_notes"("offer_revision_id");
