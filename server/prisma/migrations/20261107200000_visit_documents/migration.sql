-- v1.63.14 (MVP §29, §19, §20; the clinic tester's notes of 2026-11-05, owner's decisions of 2026-11-05 / 2026-11-06): visit documents - the medical report (numbered, signed, immutable), and the
-- clinic's editable wording of it and of the review notice. Additive: three enums, two tables with their indexes and checks, five permission pairs and the grants of existing organisations.
-- The sick leave is NOT built (VD4, VD8): the document kind enum holds `medical_report` only and no table has a rest-days or leave column.
-- Rollback: prisma/rollback/20261107200000_visit_documents.sql (safe only before the first document exists).
CREATE TYPE "VisitDocumentKind" AS ENUM ('medical_report');
CREATE TYPE "VisitDocumentStatus" AS ENUM ('issued', 'cancelled');
CREATE TYPE "VisitDocumentTemplateKind" AS ENUM ('medical_report', 'review_notice');

CREATE TABLE "visit_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "kind" "VisitDocumentKind" NOT NULL,
    "status" "VisitDocumentStatus" NOT NULL DEFAULT 'issued',
    "number" VARCHAR(20) NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "issued_by" UUID NOT NULL,
    "issuer_name" VARCHAR(255) NOT NULL,
    "issuer_name_ar" VARCHAR(255),
    "issuer_specialty" VARCHAR(120),
    "issuer_license" VARCHAR(60) NOT NULL,
    "wording_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "body_ar" TEXT,
    "body_en" TEXT,
    "patient_id_number" VARCHAR(40),
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(300),
    "supersedes_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "visit_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "visit_document_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "kind" "VisitDocumentTemplateKind" NOT NULL,
    "body_ar" TEXT NOT NULL,
    "body_en" TEXT NOT NULL,
    "is_seed" BOOLEAN NOT NULL DEFAULT true,
    "confirmed_at" TIMESTAMP(3),
    "confirmed_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "visit_document_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "visit_documents_supersedes_id_key" ON "visit_documents"("supersedes_id");
CREATE UNIQUE INDEX "visit_documents_organization_id_number_key" ON "visit_documents"("organization_id", "number");
CREATE INDEX "visit_documents_organization_id_encounter_id_idx" ON "visit_documents"("organization_id", "encounter_id");
CREATE INDEX "visit_documents_organization_id_patient_id_issued_at_idx" ON "visit_documents"("organization_id", "patient_id", "issued_at");
CREATE UNIQUE INDEX "visit_document_templates_organization_id_kind_key" ON "visit_document_templates"("organization_id", "kind");

ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "visit_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "visit_document_templates" ADD CONSTRAINT "visit_document_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "visit_document_templates" ADD CONSTRAINT "visit_document_templates_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "visit_document_templates" ADD CONSTRAINT "visit_document_templates_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- §29.1 checks. The number is a medical report's (`MR-`); a document has the doctor's text in at least one language; a cancelled one has its reason and time, an issued one neither.
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_number_check" CHECK ("number" LIKE 'MR-%');
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_body_check" CHECK (
  ("body_ar" IS NOT NULL OR "body_en" IS NOT NULL)
  AND ("body_ar" IS NULL OR char_length("body_ar") BETWEEN 1 AND 12000)
  AND ("body_en" IS NULL OR char_length("body_en") BETWEEN 1 AND 12000));
ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_cancel_check" CHECK (
  ("status" = 'issued' AND "cancelled_at" IS NULL AND "cancel_reason" IS NULL)
  OR ("status" = 'cancelled' AND "cancelled_at" IS NOT NULL AND "cancel_reason" IS NOT NULL AND char_length("cancel_reason") BETWEEN 3 AND 300));

-- Row-level security: every document and template belongs to one organisation (D3 P1: the bypass group role has its own policy beside the tenant one).
ALTER TABLE "visit_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "visit_documents" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "visit_documents" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
ALTER TABLE "visit_document_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_document_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "visit_document_templates" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "visit_document_templates" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();

-- ---- DATA STEP 1: the five permission pairs (new organisations get them from config/permissions.ts) -------------------------
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'visit_documents', 'read'), (gen_random_uuid(), 'visit_documents', 'write'), (gen_random_uuid(), 'visit_documents', 'print'),
       (gen_random_uuid(), 'visit_documents', 'wording'), (gen_random_uuid(), 'visit_documents', 'confirm')
ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEP 2: every existing organisation's system roles (row-level security applies: each as its organisation) ----------
--   read: Owner, Admin, Assistant all; Doctor own · write: Owner, Admin all; Doctor own · wording: Owner, Admin · print: Owner, Admin, Assistant, Receptionist all; Doctor own · confirm: Owner.
--   Custom roles get nothing (the Owner grants in Roles). The templates are seeded insert-only by the service at first use.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", g."scope"::"PermissionScope"
    FROM (VALUES
      ('owner', 'read', 'all'), ('admin', 'read', 'all'), ('assistant', 'read', 'all'), ('doctor', 'read', 'own'),
      ('owner', 'write', 'all'), ('admin', 'write', 'all'), ('doctor', 'write', 'own'),
      ('owner', 'wording', 'all'), ('admin', 'wording', 'all'),
      ('owner', 'print', 'all'), ('admin', 'print', 'all'), ('assistant', 'print', 'all'), ('receptionist', 'print', 'all'), ('doctor', 'print', 'own'),
      ('owner', 'confirm', 'all')
    ) AS g ("slug", "action", "scope")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = 'visit_documents' AND p."action" = g."action"
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
