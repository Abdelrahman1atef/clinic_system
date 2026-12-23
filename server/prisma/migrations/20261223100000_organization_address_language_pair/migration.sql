-- #466: the clinic address and the payment instruction get the language pair the clinic name already has.
--
-- Additive only. The existing `address` and `payment_instructions` keep their values and stay the default line: every
-- existing clinic prints exactly what it printed before this migration, because a document falls back to the filled
-- language when its own is empty (see `buildOrganizationHeader` and `InvoiceReport`). No backfill: copying one language
-- into the other would show the same sentence twice in the settings screen and leave a person working out which is which.
ALTER TABLE "organizations" ADD COLUMN "address_ar" VARCHAR(255);
ALTER TABLE "organizations" ADD COLUMN "payment_instructions_ar" VARCHAR(255);
