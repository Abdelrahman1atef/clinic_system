-- 038 (MVP v1.34 §27): dermatology module — six tables under forced row-level security, permission grants, plans,
-- the module flag and the registry entry requested → beta. Additive only (no existing column changes).

-- CreateEnum
CREATE TYPE "DermBodySite" AS ENUM ('scalp', 'face', 'forehead_temples', 'eyelid_periocular', 'eye', 'nose', 'cheek', 'lips_perioral', 'mouth', 'tongue', 'teeth_gingivae', 'beard_area', 'neck', 'ear', 'toe', 'foot_plantar', 'palmoplantar', 'hand_palmar', 'finger_thumb', 'forearm_wrist', 'arm', 'leg_ankle', 'thigh', 'fingernails', 'nails_paronychial', 'toenails', 'trunk', 'flexures', 'genital', 'penis', 'vulva', 'scrotum', 'perianal_perineal', 'breast_nipple', 'umbilicus', 'axilla');

-- CreateEnum
CREATE TYPE "DermSide" AS ENUM ('left', 'right', 'midline', 'none');

-- CreateEnum
CREATE TYPE "DermView" AS ENUM ('front', 'back');

-- CreateEnum
CREATE TYPE "DermLesionType" AS ENUM ('macule', 'patch', 'papule', 'plaque', 'nodule', 'vesicle', 'bulla', 'pustule', 'wheal', 'cyst', 'erosion', 'ulcer', 'crust', 'scale', 'scar', 'naevus', 'other');

-- CreateEnum
CREATE TYPE "DermColour" AS ENUM ('skin_coloured', 'pink', 'red', 'purple', 'brown', 'dark_brown', 'black', 'blue_grey', 'white', 'yellow', 'multicoloured');

-- CreateEnum
CREATE TYPE "DermBorder" AS ENUM ('well_defined', 'ill_defined', 'irregular');

-- CreateEnum
CREATE TYPE "DermDistribution" AS ENUM ('single', 'grouped', 'linear', 'annular', 'scattered', 'symmetrical', 'generalised');

-- CreateEnum
CREATE TYPE "DermLesionStatus" AS ENUM ('active', 'resolved', 'excised');

-- CreateEnum
CREATE TYPE "DermAnswer" AS ENUM ('yes', 'no', 'not_assessed');

-- CreateEnum
CREATE TYPE "DermBiopsyMethod" AS ENUM ('shave', 'punch', 'incisional', 'excisional');

-- CreateEnum
CREATE TYPE "DermBiopsyStatus" AS ENUM ('awaiting_result', 'resulted', 'cancelled');

-- CreateEnum
CREATE TYPE "DermMargins" AS ENUM ('clear', 'involved', 'not_stated');

-- CreateEnum
CREATE TYPE "DermInformedHow" AS ENUM ('in_person', 'phone', 'message');

-- CreateEnum
CREATE TYPE "DermSettingsKind" AS ENUM ('laser', 'cryotherapy', 'injection');

-- CreateTable
CREATE TABLE "derm_lesions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "patient_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "body_site" "DermBodySite" NOT NULL,
    "side" "DermSide" NOT NULL DEFAULT 'none',
    "view" "DermView" NOT NULL,
    "pos_x" DECIMAL(4,3) NOT NULL,
    "pos_y" DECIMAL(4,3) NOT NULL,
    "lesion_type" "DermLesionType" NOT NULL,
    "size_mm" DECIMAL(4,1),
    "colour" "DermColour",
    "border" "DermBorder",
    "distribution" "DermDistribution",
    "note" VARCHAR(1000),
    "status" "DermLesionStatus" NOT NULL DEFAULT 'active',
    "status_on" DATE,
    "warning_abcde" BOOLEAN NOT NULL DEFAULT false,
    "clinical_concern" BOOLEAN NOT NULL DEFAULT false,
    "first_encounter_id" UUID,
    "created_by" UUID NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "derm_lesions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "derm_lesion_observations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "lesion_id" UUID NOT NULL,
    "encounter_id" UUID,
    "observed_on" DATE NOT NULL,
    "size_mm" DECIMAL(4,1),
    "asymmetry" "DermAnswer" NOT NULL DEFAULT 'not_assessed',
    "border_irregular" "DermAnswer" NOT NULL DEFAULT 'not_assessed',
    "colour_varied" "DermAnswer" NOT NULL DEFAULT 'not_assessed',
    "diameter_6mm" "DermAnswer" NOT NULL DEFAULT 'not_assessed',
    "evolving" "DermAnswer" NOT NULL DEFAULT 'not_assessed',
    "dermoscopy_note" VARCHAR(1000),
    "note" VARCHAR(1000),
    "recorded_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "derm_lesion_observations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "derm_lesion_photos" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "lesion_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "observation_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "derm_lesion_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "derm_biopsies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "lesion_id" UUID NOT NULL,
    "encounter_id" UUID,
    "procedure_id" UUID,
    "taken_on" DATE NOT NULL,
    "method" "DermBiopsyMethod" NOT NULL,
    "laboratory" VARCHAR(150),
    "specimen_label" VARCHAR(60),
    "status" "DermBiopsyStatus" NOT NULL DEFAULT 'awaiting_result',
    "cancel_reason" VARCHAR(300),
    "diagnosis_item_id" UUID,
    "diagnosis_text" VARCHAR(300),
    "margins" "DermMargins",
    "resulted_on" DATE,
    "report_document_id" UUID,
    "patient_informed_on" DATE,
    "patient_informed_how" "DermInformedHow",
    "recorded_by" UUID NOT NULL,
    "resulted_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "derm_biopsies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "derm_procedure_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "procedure_id" UUID NOT NULL,
    "kind" "DermSettingsKind" NOT NULL,
    "settings" JSONB NOT NULL,
    "lesion_ids" UUID[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "derm_procedure_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "derm_photo_consents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "patient_id" UUID NOT NULL,
    "clinical_record" BOOLEAN NOT NULL,
    "teaching" BOOLEAN NOT NULL,
    "publication" BOOLEAN NOT NULL,
    "consented_on" DATE NOT NULL,
    "verbal" BOOLEAN NOT NULL DEFAULT false,
    "signed_document_id" UUID,
    "withdrawn_on" DATE,
    "recorded_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "derm_photo_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "derm_lesions_organization_id_patient_id_idx" ON "derm_lesions"("organization_id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "derm_lesions_patient_id_number_key" ON "derm_lesions"("patient_id", "number");

-- CreateIndex
CREATE INDEX "derm_lesion_observations_lesion_id_observed_on_idx" ON "derm_lesion_observations"("lesion_id", "observed_on" DESC);

-- CreateIndex
CREATE INDEX "derm_lesion_observations_organization_id_idx" ON "derm_lesion_observations"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "derm_lesion_photos_document_id_key" ON "derm_lesion_photos"("document_id");

-- CreateIndex
CREATE INDEX "derm_lesion_photos_lesion_id_idx" ON "derm_lesion_photos"("lesion_id");

-- CreateIndex
CREATE INDEX "derm_lesion_photos_organization_id_idx" ON "derm_lesion_photos"("organization_id");

-- CreateIndex
CREATE INDEX "derm_biopsies_lesion_id_idx" ON "derm_biopsies"("lesion_id");

-- CreateIndex
CREATE INDEX "derm_biopsies_organization_id_status_idx" ON "derm_biopsies"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "derm_procedure_settings_procedure_id_key" ON "derm_procedure_settings"("procedure_id");

-- CreateIndex
CREATE INDEX "derm_procedure_settings_organization_id_idx" ON "derm_procedure_settings"("organization_id");

-- CreateIndex
CREATE INDEX "derm_photo_consents_patient_id_consented_on_idx" ON "derm_photo_consents"("patient_id", "consented_on" DESC);

-- CreateIndex
CREATE INDEX "derm_photo_consents_organization_id_idx" ON "derm_photo_consents"("organization_id");

-- AddForeignKey
ALTER TABLE "derm_lesions" ADD CONSTRAINT "derm_lesions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesions" ADD CONSTRAINT "derm_lesions_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesions" ADD CONSTRAINT "derm_lesions_first_encounter_id_fkey" FOREIGN KEY ("first_encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesions" ADD CONSTRAINT "derm_lesions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_observations" ADD CONSTRAINT "derm_lesion_observations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_observations" ADD CONSTRAINT "derm_lesion_observations_lesion_id_fkey" FOREIGN KEY ("lesion_id") REFERENCES "derm_lesions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_observations" ADD CONSTRAINT "derm_lesion_observations_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_observations" ADD CONSTRAINT "derm_lesion_observations_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_photos" ADD CONSTRAINT "derm_lesion_photos_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_photos" ADD CONSTRAINT "derm_lesion_photos_lesion_id_fkey" FOREIGN KEY ("lesion_id") REFERENCES "derm_lesions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_photos" ADD CONSTRAINT "derm_lesion_photos_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_lesion_photos" ADD CONSTRAINT "derm_lesion_photos_observation_id_fkey" FOREIGN KEY ("observation_id") REFERENCES "derm_lesion_observations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_lesion_id_fkey" FOREIGN KEY ("lesion_id") REFERENCES "derm_lesions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_diagnosis_item_id_fkey" FOREIGN KEY ("diagnosis_item_id") REFERENCES "clinical_catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_report_document_id_fkey" FOREIGN KEY ("report_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_biopsies" ADD CONSTRAINT "derm_biopsies_resulted_by_fkey" FOREIGN KEY ("resulted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_procedure_settings" ADD CONSTRAINT "derm_procedure_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_procedure_settings" ADD CONSTRAINT "derm_procedure_settings_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_photo_consents" ADD CONSTRAINT "derm_photo_consents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_photo_consents" ADD CONSTRAINT "derm_photo_consents_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_photo_consents" ADD CONSTRAINT "derm_photo_consents_signed_document_id_fkey" FOREIGN KEY ("signed_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "derm_photo_consents" ADD CONSTRAINT "derm_photo_consents_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- 038 (MVP v1.34 §27.2): row-level security — every dermatology row belongs to one organisation --------------------
ALTER TABLE "derm_lesions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "derm_lesions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "derm_lesions" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "derm_lesion_observations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "derm_lesion_observations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "derm_lesion_observations" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "derm_lesion_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "derm_lesion_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "derm_lesion_photos" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "derm_biopsies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "derm_biopsies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "derm_biopsies" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "derm_procedure_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "derm_procedure_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "derm_procedure_settings" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "derm_photo_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "derm_photo_consents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "derm_photo_consents" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- ---- DATA STEP 1 (§27.5): the derm_chart permission pairs and the system roles' grants (perio_charting pattern) --------
INSERT INTO "permissions" ("id", "resource", "action") VALUES
  (gen_random_uuid(), 'derm_chart', 'read'),
  (gen_random_uuid(), 'derm_chart', 'write'),
  (gen_random_uuid(), 'derm_chart', 'observe')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
  ('owner', 'derm_chart', 'read', 'all'), ('owner', 'derm_chart', 'write', 'all'), ('owner', 'derm_chart', 'observe', 'all'),
  ('admin', 'derm_chart', 'read', 'all'), ('admin', 'derm_chart', 'write', 'all'), ('admin', 'derm_chart', 'observe', 'all'),
  ('doctor', 'derm_chart', 'read', 'all'), ('doctor', 'derm_chart', 'write', 'all'), ('doctor', 'derm_chart', 'observe', 'all'),
  ('assistant', 'derm_chart', 'read', 'all'), ('assistant', 'derm_chart', 'observe', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- ---- DATA STEP 2 (§27.1 DM1): every plan carries the module; the dermatology specialty is what gates it (prices D4) ----
UPDATE "plans" SET "module_keys" = array_append("module_keys", 'derm.chart')
WHERE NOT ('derm.chart' = ANY("module_keys"));

-- ---- DATA STEP 3: the module's global switch, on ---------------------------------------------------------------------
INSERT INTO "feature_flags" ("id", "key", "description", "description_ar", "default_enabled")
VALUES (gen_random_uuid(), 'derm.chart', 'Global switch for derm.chart', 'مفتاح عام للميزة derm.chart', true)
ON CONFLICT ("key") DO NOTHING;

-- ---- DATA STEP 4 (§27.1 DM2): the registry entry moves requested → beta — only while nobody has changed it -----------
WITH moved AS (
  UPDATE "specialties" SET
    "status" = 'beta',
    "module_keys" = ARRAY['derm.chart'],
    "summary" = CASE WHEN "summary" = '' THEN 'Lesion mapping, photo follow-up and biopsy tracking for dermatology clinics — early access with design partners.' ELSE "summary" END,
    "summary_ar" = CASE WHEN "summary_ar" = '' THEN 'خريطة للآفات الجلدية ومتابعة بالصور وتتبع للخزعات لعيادات الجلدية — وصول مبكر مع عيادات شريكة.' ELSE "summary_ar" END,
    "coverage" = CASE WHEN "coverage" = '[]'::jsonb THEN '[
      {"key": "skin_map", "text": "Body map of skin lesions on the standard body sites", "text_ar": "خريطة الجسم للآفات الجلدية على مواضع الجسم المعتمدة", "included": true},
      {"key": "lesion_photos", "text": "Lesion follow-up with dated photographs, compared side by side", "text_ar": "متابعة الآفة بصور مؤرخة ومقارنتها جنبًا إلى جنب", "included": true},
      {"key": "biopsies", "text": "Biopsies tracked until the result is recorded and the patient told", "text_ar": "تتبع الخزعات حتى تسجيل النتيجة وإبلاغ المريض", "included": true},
      {"key": "treatment_plans", "text": "Procedures with their settings and multi-session courses", "text_ar": "الإجراءات مع إعداداتها والجلسات المتعددة", "included": true},
      {"text": "Photo consent and bilingual printouts", "text_ar": "موافقة التصوير ومطبوعات باللغتين", "included": true}
    ]'::jsonb ELSE "coverage" END,
    "updated_at" = now()
  WHERE "slug" = 'dermatology' AND "status" = 'requested'
  RETURNING "id"
)
INSERT INTO "specialty_status_changes" ("id", "specialty_id", "from_status", "to_status", "note")
SELECT gen_random_uuid(), "id", 'requested', 'beta', 'Feature 038: dermatology module in beta (design partners)' FROM moved;
