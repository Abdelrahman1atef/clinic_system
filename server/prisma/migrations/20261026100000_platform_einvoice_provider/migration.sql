-- 044 (MVP v1.42 rule B18; audit 2026-10-25 FIN-03): which e-invoicing provider issued a platform document, so a document
-- from the sandbox provider prints as *Test document — not a tax invoice*. Additive (nullable columns); every document
-- issued so far went through the sandbox — the only provider there has been — so those are marked as such.
ALTER TABLE "platform_invoices" ADD COLUMN "einvoice_provider" VARCHAR(30);
ALTER TABLE "platform_credit_notes" ADD COLUMN "einvoice_provider" VARCHAR(30);

UPDATE "platform_invoices" SET "einvoice_provider" = 'sandbox' WHERE "einvoice_uuid" IS NOT NULL;
UPDATE "platform_credit_notes" SET "einvoice_provider" = 'sandbox' WHERE "einvoice_uuid" IS NOT NULL;
