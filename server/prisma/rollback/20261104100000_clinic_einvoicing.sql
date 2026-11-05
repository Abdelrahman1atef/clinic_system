-- Rollback of 20261104100000_clinic_einvoicing (feature 063). ONLY while no e-invoice document exists: a document is a tax record. Run
-- `SELECT count(*) FROM einvoice_documents;` first - it must be 0; with documents present do not roll back, the signed XML would be lost.
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "resource" = 'einvoicing');
DELETE FROM "permissions" WHERE "resource" = 'einvoicing';

DROP TABLE IF EXISTS "einvoice_attempts";
DROP TABLE IF EXISTS "einvoice_documents";
DROP FUNCTION IF EXISTS einvoice_documents_immutable();
DROP TABLE IF EXISTS "einvoice_units";
DROP TABLE IF EXISTS "einvoice_settings";

ALTER TABLE "invoices" DROP COLUMN IF EXISTS "einvoice_mode";
ALTER TABLE "credit_notes" DROP COLUMN IF EXISTS "einvoice_mode";

DROP TYPE IF EXISTS "InvoiceEInvoiceMode";
DROP TYPE IF EXISTS "InsurerShareMode";
DROP TYPE IF EXISTS "EInvoiceDocStatus";
DROP TYPE IF EXISTS "EInvoiceDocType";
DROP TYPE IF EXISTS "EInvoiceBuyerKind";
DROP TYPE IF EXISTS "EInvoiceDocKind";
DROP TYPE IF EXISTS "EInvoiceUnitStatus";
DROP TYPE IF EXISTS "EInvoiceEnvironment";
