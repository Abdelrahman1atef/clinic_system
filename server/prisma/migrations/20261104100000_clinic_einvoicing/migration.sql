-- 063 (MVP v1.63 §12 rule 43, §19, §20; specs/063-clinic-einvoicing/data-model.md; finish plan D2 / D3 / D18): clinic e-invoicing (ZATCA Phase 1 + 2).
-- Four new tenant tables under forced row-level security (each with its `rls_bypass` policy, D3 P1), `einvoice_mode` on invoices and credit notes, the
-- permission pair `einvoicing:read|manage` with the grants of existing organisations.
--
-- rollback-safe: additive tables and defaulted columns; nothing existing is changed and a clinic that does not use the feature never writes to them.
-- prisma/rollback/20261104100000_clinic_einvoicing.sql drops them - only before the first e-invoice document exists (a document is a tax record: never roll back after).

-- ---- enums ------------------------------------------------------------------------------------------------------------------------------
CREATE TYPE "EInvoiceEnvironment" AS ENUM ('sandbox', 'simulation', 'production');
CREATE TYPE "EInvoiceUnitStatus" AS ENUM ('registered', 'compliance', 'onboarded', 'expired', 'revoked');
CREATE TYPE "EInvoiceDocKind" AS ENUM ('invoice', 'credit_note');
CREATE TYPE "EInvoiceBuyerKind" AS ENUM ('patient', 'insurer');
CREATE TYPE "EInvoiceDocType" AS ENUM ('simplified', 'standard');
CREATE TYPE "EInvoiceDocStatus" AS ENUM ('pending', 'reported', 'cleared', 'rejected');
CREATE TYPE "InsurerShareMode" AS ENUM ('patient_only', 'split');
CREATE TYPE "InvoiceEInvoiceMode" AS ENUM ('none', 'phase1', 'phase2');

-- ---- columns on invoices and credit notes -----------------------------------------------------------------------------------------------
ALTER TABLE "invoices" ADD COLUMN "einvoice_mode" "InvoiceEInvoiceMode" NOT NULL DEFAULT 'none';
ALTER TABLE "credit_notes" ADD COLUMN "einvoice_mode" "InvoiceEInvoiceMode" NOT NULL DEFAULT 'none';

-- ---- einvoice_settings ------------------------------------------------------------------------------------------------------------------
CREATE TABLE "einvoice_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "environment" "EInvoiceEnvironment" NOT NULL DEFAULT 'sandbox',
    "vat_number" VARCHAR(15),
    "legal_name" VARCHAR(200),
    "legal_name_en" VARCHAR(200),
    "address_building" VARCHAR(10),
    "address_street" VARCHAR(200),
    "address_district" VARCHAR(100),
    "address_city" VARCHAR(100),
    "address_postal" VARCHAR(10),
    "cr_number" VARCHAR(20),
    "insurer_share_mode" "InsurerShareMode" NOT NULL DEFAULT 'patient_only',
    "emergency_phase1" BOOLEAN NOT NULL DEFAULT false,
    "emergency_phase1_since" TIMESTAMP(3),
    "emergency_phase1_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "einvoice_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "einvoice_settings_vat_number_check" CHECK ("vat_number" IS NULL OR "vat_number" ~ '^[0-9]{15}$')
);

CREATE UNIQUE INDEX "einvoice_settings_organization_id_key" ON "einvoice_settings"("organization_id");

-- ---- einvoice_units ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE "einvoice_units" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "branch_id" UUID,
    "environment" "EInvoiceEnvironment" NOT NULL,
    "status" "EInvoiceUnitStatus" NOT NULL DEFAULT 'registered',
    "common_name" VARCHAR(200) NOT NULL,
    "serial" VARCHAR(100) NOT NULL,
    "private_key_box" JSONB NOT NULL,
    "csr_pem" TEXT NOT NULL,
    "compliance_certificate" TEXT,
    "production_certificate" TEXT,
    "compliance_secret_box" JSONB,
    "production_secret_box" JSONB,
    "compliance_request_id" VARCHAR(100),
    "production_request_id" VARCHAR(100),
    "compliance_checks" JSONB NOT NULL DEFAULT '[]',
    "certificate_expires_at" TIMESTAMP(3),
    "last_icv" BIGINT NOT NULL DEFAULT 0,
    "last_hash" TEXT NOT NULL,
    "onboarded_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "einvoice_units_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "einvoice_units_last_icv_check" CHECK ("last_icv" >= 0)
);

CREATE INDEX "einvoice_units_organization_id_environment_idx" ON "einvoice_units"("organization_id", "environment");
-- One live unit per clinic, environment and branch (an empty branch = the whole clinic; Q5, planner 2026-11-03); a revoked or expired unit is replaced by a new one.
CREATE UNIQUE INDEX "einvoice_units_live_key" ON "einvoice_units"("organization_id", "environment", COALESCE("branch_id", '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE "status" IN ('registered', 'compliance', 'onboarded');

-- ---- einvoice_documents -----------------------------------------------------------------------------------------------------------------
CREATE TABLE "einvoice_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "unit_id" UUID NOT NULL,
    "invoice_id" UUID,
    "credit_note_id" UUID,
    "kind" "EInvoiceDocKind" NOT NULL,
    "buyer_kind" "EInvoiceBuyerKind" NOT NULL,
    "doc_type" "EInvoiceDocType" NOT NULL,
    "uuid" UUID NOT NULL,
    "icv" BIGINT NOT NULL,
    "pih" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "xml" TEXT NOT NULL,
    "qr" TEXT NOT NULL,
    "cleared_xml" TEXT,
    "cleared_qr" TEXT,
    "total" DECIMAL(13,2) NOT NULL,
    "vat_total" DECIMAL(13,2) NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "status" "EInvoiceDocStatus" NOT NULL DEFAULT 'pending',
    "first_pending_at" TIMESTAMP(3) NOT NULL,
    "next_attempt_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "reported_at" TIMESTAMP(3),
    "zatca_message" TEXT,
    "warned_20h_at" TIMESTAMP(3),
    "warned_24h_at" TIMESTAMP(3),
    "environment" "EInvoiceEnvironment" NOT NULL,
    -- the seller exactly as the signed XML and QR name it at issue (name, English name, VAT and CR number, address parts, the clinic's time zone): a reprint never follows later changes of the settings
    "seller" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "einvoice_documents_pkey" PRIMARY KEY ("id"),
    -- exactly one of the two clinic records
    CONSTRAINT "einvoice_documents_source_check" CHECK (("invoice_id" IS NOT NULL) <> ("credit_note_id" IS NOT NULL)),
    CONSTRAINT "einvoice_documents_kind_check" CHECK (("kind" = 'invoice' AND "invoice_id" IS NOT NULL) OR ("kind" = 'credit_note' AND "credit_note_id" IS NOT NULL)),
    CONSTRAINT "einvoice_documents_icv_check" CHECK ("icv" >= 1)
);

CREATE UNIQUE INDEX "einvoice_documents_unit_id_icv_key" ON "einvoice_documents"("unit_id", "icv");
CREATE UNIQUE INDEX "einvoice_documents_invoice_buyer_key" ON "einvoice_documents"("invoice_id", "buyer_kind") WHERE "invoice_id" IS NOT NULL;
CREATE UNIQUE INDEX "einvoice_documents_credit_note_buyer_key" ON "einvoice_documents"("credit_note_id", "buyer_kind") WHERE "credit_note_id" IS NOT NULL;
CREATE INDEX "einvoice_documents_organization_id_status_first_pending_at_idx" ON "einvoice_documents"("organization_id", "status", "first_pending_at");
CREATE INDEX "einvoice_documents_organization_id_invoice_id_idx" ON "einvoice_documents"("organization_id", "invoice_id");
CREATE INDEX "einvoice_documents_status_next_attempt_at_idx" ON "einvoice_documents"("status", "next_attempt_at");

-- The generated content of a document never changes (a tax record): only the status, the answers, the retry bookkeeping and the cleared copy move.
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

CREATE TRIGGER einvoice_documents_immutable BEFORE UPDATE ON "einvoice_documents" FOR EACH ROW EXECUTE FUNCTION einvoice_documents_immutable();

-- No delete trigger: no route and no job deletes a document; only the clinic's own deletion (data lifecycle, planner decision T057) removes them, and it must be able to.

-- ---- einvoice_attempts ------------------------------------------------------------------------------------------------------------------
CREATE TABLE "einvoice_attempts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "document_id" UUID,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" VARCHAR(20) NOT NULL,
    "outcome" VARCHAR(20) NOT NULL,
    "http_status" INTEGER,
    "message" TEXT,

    CONSTRAINT "einvoice_attempts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "einvoice_attempts_organization_id_at_idx" ON "einvoice_attempts"("organization_id", "at");
CREATE INDEX "einvoice_attempts_document_id_idx" ON "einvoice_attempts"("document_id");

-- ---- foreign keys -----------------------------------------------------------------------------------------------------------------------
ALTER TABLE "einvoice_settings" ADD CONSTRAINT "einvoice_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_units" ADD CONSTRAINT "einvoice_units_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_units" ADD CONSTRAINT "einvoice_units_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_documents" ADD CONSTRAINT "einvoice_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_documents" ADD CONSTRAINT "einvoice_documents_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "einvoice_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_documents" ADD CONSTRAINT "einvoice_documents_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_documents" ADD CONSTRAINT "einvoice_documents_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_attempts" ADD CONSTRAINT "einvoice_attempts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "einvoice_attempts" ADD CONSTRAINT "einvoice_attempts_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "einvoice_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- row-level security: tenant isolation + the audited bypass role (D3 P1) -----------------------------------------------------------------
ALTER TABLE "einvoice_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "einvoice_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "einvoice_settings" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "einvoice_settings" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "einvoice_units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "einvoice_units" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "einvoice_units" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "einvoice_units" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "einvoice_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "einvoice_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "einvoice_documents" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "einvoice_documents" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "einvoice_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "einvoice_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "einvoice_attempts" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "einvoice_attempts" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- ---- DATA STEP 1: the `einvoicing:read` and `einvoicing:manage` permissions ---------------------------------------------------------------
INSERT INTO "permissions" ("id", "resource", "action") VALUES (gen_random_uuid(), 'einvoicing', 'read') ON CONFLICT ("resource", "action") DO NOTHING;
INSERT INTO "permissions" ("id", "resource", "action") VALUES (gen_random_uuid(), 'einvoicing', 'manage') ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEP 2: every existing organisation's system roles ---------------------------------------------------------------------------
-- Row-level security applies to the migration's role too (FORCE): each organisation's roles are read and written as that organisation. Owner: read + manage
-- (all); Admin and Accountant: read (all); everyone else and custom roles: none (the Owner grants it in Roles). Idempotent.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", 'all'::"PermissionScope"
    FROM (VALUES ('owner', 'read'), ('owner', 'manage'), ('admin', 'read'), ('accountant', 'read')) AS g ("slug", "action")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = 'einvoicing' AND p."action" = g."action"
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
