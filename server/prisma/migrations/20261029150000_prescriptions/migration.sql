-- 053 (MVP v1.51 §28 Prescriptions, phase 1a; §5, §19, §20, §25): the clinic's drug catalogue and prescriptions issued in a
-- visit — four tables under forced row-level security, `organizations.prescription_paper_size`, the permission pairs with the
-- system roles' grants, `core.prescriptions` on every plan and its global flag. Additive only: new tables, one column with a
-- default, data rows. The previous release reads none of it. The starter drug list is inserted by the application (insert-only
-- per clinic holding a dental specialty, §28 RX13), never here.

-- CreateEnum
CREATE TYPE "DrugForm" AS ENUM ('tablet', 'capsule', 'suspension', 'syrup', 'solution', 'mouthwash', 'gel', 'paste', 'ointment', 'cream', 'drops', 'lozenge', 'spray', 'other');

-- CreateEnum
CREATE TYPE "DrugRoute" AS ENUM ('oral', 'oromucosal', 'topical', 'sublingual', 'other');

-- CreateEnum
CREATE TYPE "DoseUnit" AS ENUM ('mg', 'g', 'ml', 'tablet', 'capsule', 'drop', 'application', 'puff', 'lozenge', 'sachet', 'other');

-- CreateEnum
CREATE TYPE "DoseFrequency" AS ENUM ('once_daily', 'bid', 'tid', 'qid', 'q4h', 'q6h', 'q8h', 'q12h', 'at_bedtime', 'stat');

-- CreateEnum
CREATE TYPE "QuantityUnit" AS ENUM ('tablet', 'capsule', 'ml', 'bottle', 'tube', 'pack', 'sachet', 'other');

-- CreateEnum
CREATE TYPE "DrugPregnancyAdvice" AS ENUM ('none', 'caution', 'avoid');

-- CreateEnum
CREATE TYPE "PrescriptionStatus" AS ENUM ('draft', 'issued', 'cancelled');

-- CreateEnum
CREATE TYPE "PrescriptionPaymentRoute" AS ENUM ('cash', 'insurance');

-- CreateEnum
CREATE TYPE "PrescriptionPaperSize" AS ENUM ('a5', 'a4');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN "prescription_paper_size" "PrescriptionPaperSize" NOT NULL DEFAULT 'a5';

-- CreateTable
CREATE TABLE "drug_catalog_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "seed_key" VARCHAR(80),
    "generic_name" VARCHAR(150) NOT NULL,
    "generic_name_ar" VARCHAR(150),
    "brand_names" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "search_text" TEXT NOT NULL DEFAULT '',
    "form" "DrugForm" NOT NULL,
    "route" "DrugRoute" NOT NULL,
    "strength" VARCHAR(60) NOT NULL,
    "strength_mg" DECIMAL(10,3),
    "strength_per_ml" DECIMAL(10,3),
    "atc_code" VARCHAR(10),
    "default_dose" DECIMAL(8,2),
    "dose_unit" "DoseUnit",
    "default_frequency" "DoseFrequency",
    "default_duration_days" SMALLINT,
    "default_instructions_en" VARCHAR(300),
    "default_instructions_ar" VARCHAR(300),
    "max_daily_mg_adult" DECIMAL(10,2),
    "min_age_years" DECIMAL(4,1),
    "paed_mg_per_kg_dose_min" DECIMAL(8,2),
    "paed_mg_per_kg_dose_max" DECIMAL(8,2),
    "paed_max_mg_per_kg_day" DECIMAL(8,2),
    "paed_max_single_mg" DECIMAL(8,2),
    "safety_classes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pregnancy" "DrugPregnancyAdvice" NOT NULL DEFAULT 'none',
    "controlled" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drug_catalog_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescriptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "prescriber_id" UUID NOT NULL,
    "status" "PrescriptionStatus" NOT NULL DEFAULT 'draft',
    "number" VARCHAR(20),
    "verification_code" CHAR(8),
    "issued_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(300),
    "supersedes_id" UUID,
    "payment_route" "PrescriptionPaymentRoute" NOT NULL DEFAULT 'cash',
    "coverage_snapshot" JSONB,
    "patient_age_months" INTEGER,
    "weight_kg" DECIMAL(5,2),
    "weight_on" DATE,
    "allergies_snapshot" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "prescriber_snapshot" JSONB,
    "print_language" VARCHAR(2) NOT NULL DEFAULT 'ar',
    "notes" VARCHAR(500),
    "safety_acknowledgements" JSONB,
    "created_by" UUID NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "prescription_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "drug_catalog_item_id" UUID,
    "generic_name" VARCHAR(150) NOT NULL,
    "generic_name_ar" VARCHAR(150),
    "form" "DrugForm" NOT NULL,
    "strength" VARCHAR(60),
    "route" "DrugRoute" NOT NULL DEFAULT 'oral',
    "safety_classes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dose" DECIMAL(8,2) NOT NULL,
    "dose_unit" "DoseUnit" NOT NULL,
    "frequency" "DoseFrequency" NOT NULL,
    "prn" BOOLEAN NOT NULL DEFAULT false,
    "prn_reason" VARCHAR(120),
    "duration_days" SMALLINT,
    "quantity" DECIMAL(8,2),
    "quantity_unit" "QuantityUnit",
    "mg_per_kg" DECIMAL(6,2),
    "instructions_en" VARCHAR(300),
    "instructions_ar" VARCHAR(300),
    "substitution_allowed" BOOLEAN NOT NULL DEFAULT true,
    "indication" VARCHAR(200),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prescription_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_diagnoses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "prescription_id" UUID NOT NULL,
    "diagnosis_id" UUID NOT NULL,
    "code" VARCHAR(32),
    "name" VARCHAR(255) NOT NULL,
    "name_ar" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prescription_diagnoses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (§19 v1.51)
CREATE UNIQUE INDEX "drug_catalog_items_organization_id_seed_key_key" ON "drug_catalog_items"("organization_id", "seed_key");

-- CreateIndex
CREATE INDEX "drug_catalog_items_organization_id_is_active_idx" ON "drug_catalog_items"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "drug_catalog_items_search_text_idx" ON "drug_catalog_items" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_supersedes_id_key" ON "prescriptions"("supersedes_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_organization_id_number_key" ON "prescriptions"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_organization_id_verification_code_key" ON "prescriptions"("organization_id", "verification_code");

-- CreateIndex
CREATE INDEX "prescriptions_organization_id_patient_id_issued_at_idx" ON "prescriptions"("organization_id", "patient_id", "issued_at" DESC);

-- CreateIndex
CREATE INDEX "prescriptions_encounter_id_idx" ON "prescriptions"("encounter_id");

-- CreateIndex
CREATE INDEX "prescriptions_organization_id_branch_id_issued_at_idx" ON "prescriptions"("organization_id", "branch_id", "issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_items_prescription_id_position_key" ON "prescription_items"("prescription_id", "position");

-- CreateIndex
CREATE INDEX "prescription_items_organization_id_idx" ON "prescription_items"("organization_id");

-- CreateIndex
CREATE INDEX "prescription_items_drug_catalog_item_id_created_at_idx" ON "prescription_items"("drug_catalog_item_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_diagnoses_prescription_id_diagnosis_id_key" ON "prescription_diagnoses"("prescription_id", "diagnosis_id");

-- CreateIndex
CREATE INDEX "prescription_diagnoses_organization_id_idx" ON "prescription_diagnoses"("organization_id");

-- CreateIndex
CREATE INDEX "prescription_diagnoses_diagnosis_id_idx" ON "prescription_diagnoses"("diagnosis_id");

-- AddForeignKey
ALTER TABLE "drug_catalog_items" ADD CONSTRAINT "drug_catalog_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drug_catalog_items" ADD CONSTRAINT "drug_catalog_items_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_prescriber_id_fkey" FOREIGN KEY ("prescriber_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "prescriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_drug_catalog_item_id_fkey" FOREIGN KEY ("drug_catalog_item_id") REFERENCES "drug_catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_diagnoses" ADD CONSTRAINT "prescription_diagnoses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_diagnoses" ADD CONSTRAINT "prescription_diagnoses_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_diagnoses" ADD CONSTRAINT "prescription_diagnoses_diagnosis_id_fkey" FOREIGN KEY ("diagnosis_id") REFERENCES "diagnoses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- §28 hand-written checks (the service checks the same; these keep a bad write out whatever writes it) ---------------
ALTER TABLE "drug_catalog_items" ADD CONSTRAINT "drug_catalog_items_default_duration_days_check"
  CHECK ("default_duration_days" IS NULL OR ("default_duration_days" >= 1 AND "default_duration_days" <= 90));

ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_position_check" CHECK ("position" >= 1 AND "position" <= 10);
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_dose_check" CHECK ("dose" > 0);
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_duration_days_check"
  CHECK ("duration_days" IS NULL OR ("duration_days" >= 1 AND "duration_days" <= 90));

ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_print_language_check" CHECK ("print_language" IN ('ar', 'en'));
-- RX7: a draft has no number; an issued or cancelled prescription has its number, code and issue time.
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_issued_check" CHECK (
  ("status" = 'draft' AND "number" IS NULL AND "verification_code" IS NULL AND "issued_at" IS NULL)
  OR ("status" <> 'draft' AND "number" IS NOT NULL AND "verification_code" IS NOT NULL AND "issued_at" IS NOT NULL)
);
-- RX8: a cancelled prescription says when and why.
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_cancelled_check"
  CHECK ("status" <> 'cancelled' OR ("cancelled_at" IS NOT NULL AND "cancel_reason" IS NOT NULL));

-- ---- §28.2 (§25 P57–P60): row-level security — every prescription row belongs to one organisation -----------------------
ALTER TABLE "drug_catalog_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "drug_catalog_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "drug_catalog_items" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "prescriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prescriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "prescriptions" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "prescription_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prescription_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "prescription_items" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "prescription_diagnoses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prescription_diagnoses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "prescription_diagnoses" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- ---- DATA STEP 1 (§20 v1.51): the permission pairs -----------------------------------------------------------------------
-- New organisations get them, and their default grants, from config/permissions.ts.
INSERT INTO "permissions" ("id", "resource", "action") VALUES
  (gen_random_uuid(), 'prescriptions', 'read'),
  (gen_random_uuid(), 'prescriptions', 'write'),
  (gen_random_uuid(), 'prescriptions', 'print'),
  (gen_random_uuid(), 'drug_catalog', 'write')
ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEP 2 (§20 v1.51): every existing organisation's system roles ------------------------------------------------
-- Row-level security applies to the migration's role too (FORCE): each organisation's roles are read and written as that
-- organisation (052 pattern). Owner and Admin everything; the Doctor reads, prints and writes on the visits they provide (a);
-- the Assistant reads and prints. The Receptionist's print grant (today's issued prescriptions, RX16) comes with phase 1b;
-- the Accountant and custom roles get none (the Owner grants it in Roles). Idempotent.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", g."scope"::"PermissionScope"
    FROM (VALUES
      ('owner', 'prescriptions', 'read', 'all'), ('owner', 'prescriptions', 'write', 'all'), ('owner', 'prescriptions', 'print', 'all'),
      ('owner', 'drug_catalog', 'write', 'all'),
      ('admin', 'prescriptions', 'read', 'all'), ('admin', 'prescriptions', 'write', 'all'), ('admin', 'prescriptions', 'print', 'all'),
      ('admin', 'drug_catalog', 'write', 'all'),
      ('doctor', 'prescriptions', 'read', 'all'), ('doctor', 'prescriptions', 'write', 'own'), ('doctor', 'prescriptions', 'print', 'all'),
      ('assistant', 'prescriptions', 'read', 'all'), ('assistant', 'prescriptions', 'print', 'all')
    ) AS g ("slug", "resource", "action", "scope")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;

-- ---- DATA STEP 3 (§28 RX1, D8): every plan carries the module ------------------------------------------------------------
UPDATE "plans" SET "module_keys" = array_append("module_keys", 'core.prescriptions')
WHERE NOT ('core.prescriptions' = ANY("module_keys"));

-- ---- DATA STEP 4: the module's global switch, on — the platform can pause it until the clinical review is signed ---------
INSERT INTO "feature_flags" ("id", "key", "description", "description_ar", "default_enabled")
VALUES (gen_random_uuid(), 'core.prescriptions', 'Global switch for core.prescriptions', 'مفتاح عام للميزة core.prescriptions', true)
ON CONFLICT ("key") DO NOTHING;
