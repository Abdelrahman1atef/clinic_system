-- CreateEnum
CREATE TYPE "VisitCategory" AS ENUM ('new_consultation', 'follow_up');

-- CreateEnum
CREATE TYPE "FindingLaterality" AS ENUM ('left', 'right', 'bilateral', 'unspecified');

-- CreateEnum
CREATE TYPE "FileType" AS ENUM ('cash', 'discount', 'insurance');

-- AlterEnum
ALTER TYPE "DocumentCategory" ADD VALUE 'report';

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "rebooked_from" UUID;

-- AlterTable
ALTER TABLE "diagnoses" ADD COLUMN     "laterality" "FindingLaterality";

-- AlterTable
ALTER TABLE "encounters" ADD COLUMN     "case_closed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "case_closed_at" TIMESTAMP(3),
ADD COLUMN     "case_closed_by" UUID,
ADD COLUMN     "visit_category" "VisitCategory" NOT NULL DEFAULT 'new_consultation';

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "follow_up_window_days" SMALLINT NOT NULL DEFAULT 14,
ADD COLUMN     "voice_dictation_enabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "nationality" CHAR(2),
ADD COLUMN     "phone_secondary_normalized" VARCHAR(20),
ADD COLUMN     "photo_key" VARCHAR(255),
ADD COLUMN     "whatsapp_normalized" VARCHAR(20);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "default_room_id" UUID,
ADD COLUMN     "employee_number" VARCHAR(30);

-- CreateTable
CREATE TABLE "finding_suggestion_dismissals" (
    "id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "rule_key" VARCHAR(40) NOT NULL,
    "tooth_number" SMALLINT NOT NULL,
    "dismissed_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "finding_suggestion_dismissals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_companies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "name_ar" VARCHAR(150),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insurance_companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_coverages" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "file_type" "FileType" NOT NULL,
    "discount_pct" DECIMAL(5,2),
    "insurance_company_id" UUID,
    "insurance_class" VARCHAR(50),
    "policy_number" VARCHAR(60),
    "policy_name" VARCHAR(120),
    "member_number" VARCHAR(60),
    "card_expiry" DATE,
    "copay_pct" DECIMAL(5,2),
    "medication_copay_pct" DECIMAL(5,2),
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "valid_from" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_to" DATE,
    "recorded_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "patient_coverages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "finding_suggestion_dismissals_encounter_id_rule_key_tooth_n_key" ON "finding_suggestion_dismissals"("encounter_id", "rule_key", "tooth_number");

-- CreateIndex
CREATE UNIQUE INDEX "insurance_companies_organization_id_name_key" ON "insurance_companies"("organization_id", "name");

-- CreateIndex
CREATE INDEX "patient_coverages_patient_id_is_current_idx" ON "patient_coverages"("patient_id", "is_current");

-- CreateIndex
CREATE INDEX "patient_coverages_insurance_company_id_idx" ON "patient_coverages"("insurance_company_id");

-- CreateIndex
CREATE INDEX "appointments_rebooked_from_idx" ON "appointments"("rebooked_from");

-- CreateIndex
CREATE INDEX "encounters_patient_id_provider_id_visit_category_start_time_idx" ON "encounters"("patient_id", "provider_id", "visit_category", "start_time");

-- CreateIndex
CREATE INDEX "patients_national_id_idx" ON "patients"("national_id");

-- CreateIndex
CREATE INDEX "patients_email_idx" ON "patients"("email");

-- CreateIndex
CREATE INDEX "patients_phone_secondary_normalized_idx" ON "patients"("phone_secondary_normalized");

-- CreateIndex
CREATE INDEX "patients_whatsapp_normalized_idx" ON "patients"("whatsapp_normalized");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_default_room_id_fkey" FOREIGN KEY ("default_room_id") REFERENCES "rooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_rebooked_from_fkey" FOREIGN KEY ("rebooked_from") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_case_closed_by_fkey" FOREIGN KEY ("case_closed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding_suggestion_dismissals" ADD CONSTRAINT "finding_suggestion_dismissals_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding_suggestion_dismissals" ADD CONSTRAINT "finding_suggestion_dismissals_dismissed_by_fkey" FOREIGN KEY ("dismissed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_companies" ADD CONSTRAINT "insurance_companies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_coverages" ADD CONSTRAINT "patient_coverages_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_coverages" ADD CONSTRAINT "patient_coverages_insurance_company_id_fkey" FOREIGN KEY ("insurance_company_id") REFERENCES "insurance_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_coverages" ADD CONSTRAINT "patient_coverages_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (021 data-model Migration 1, MVP v1.16 §7 rule 14): backfill the canonical forms of the secondary
-- and WhatsApp numbers with the 013 SQL twin canonical_phone() (migration 20260927100000_patient_phone_normalized)
-- and the patient's branch country, exactly as phone_normalized was backfilled. Every patient has a branch and
-- every branch a country (both NOT NULL); canonical_phone() returns NULL for an empty number.
UPDATE "patients" p SET
    "phone_secondary_normalized" = canonical_phone(p."phone_secondary", b."country"),
    "whatsapp_normalized" = canonical_phone(p."whatsapp_number", b."country")
FROM "branches" b WHERE b."id" = p."branch_id";

-- Hand-written CHECKs (Prisma has no CHECK constraints).
-- MVP v1.16 §5: the follow-up window of §9 rule 23 is 1 to 365 days.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_follow_up_window_days_check" CHECK ("follow_up_window_days" BETWEEN 1 AND 365);

-- MVP v1.16 §9 Diagnosis: a laterality only on a finding without teeth.
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_laterality_check" CHECK ("laterality" IS NULL OR cardinality("tooth_numbers") = 0);

-- MVP v1.16 §7 rule 13: discount needs its percentage; insurance needs a company and the card expiry;
-- every percentage is 0-100.
ALTER TABLE "patient_coverages" ADD CONSTRAINT "patient_coverages_discount_check" CHECK ("file_type" <> 'discount' OR "discount_pct" IS NOT NULL);
ALTER TABLE "patient_coverages" ADD CONSTRAINT "patient_coverages_insurance_check" CHECK ("file_type" <> 'insurance' OR ("insurance_company_id" IS NOT NULL AND "card_expiry" IS NOT NULL));
ALTER TABLE "patient_coverages" ADD CONSTRAINT "patient_coverages_percentages_check" CHECK (
    ("discount_pct" IS NULL OR "discount_pct" BETWEEN 0 AND 100)
    AND ("copay_pct" IS NULL OR "copay_pct" BETWEEN 0 AND 100)
    AND ("medication_copay_pct" IS NULL OR "medication_copay_pct" BETWEEN 0 AND 100)
);

-- Hand-written partial unique indexes (MVP v1.16 §19; Prisma cannot express a WHERE clause).
-- At most one current coverage per patient (§7 rule 13).
CREATE UNIQUE INDEX "patient_coverages_patient_current_key" ON "patient_coverages"("patient_id") WHERE "is_current";

-- Staff numbers are unique within the organisation when set (§6).
CREATE UNIQUE INDEX "users_organization_id_employee_number_key" ON "users"("organization_id", "employee_number") WHERE "employee_number" IS NOT NULL;

-- DATA STEP (021 research R30/R34, MVP v1.16 §20): the Insurance Companies pairs and their default system-role
-- grants for every existing organisation ("existing organisations' system roles receive the Insurance Companies
-- defaults once, on upgrade"). Runs once per database; the pairs are new, so no administrator can have changed
-- them before. ON CONFLICT DO NOTHING keeps the step idempotent and never touches an existing grant.
-- Custom roles receive neither pair. This step stays last in the file (tests/migrations/hub-cycle-grants.test.ts).
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'insurance_companies', 'read'),
    (gen_random_uuid(), 'insurance_companies', 'write')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner',        'insurance_companies', 'read',  'all'),
    ('admin',        'insurance_companies', 'read',  'all'),
    ('doctor',       'insurance_companies', 'read',  'all'),
    ('assistant',    'insurance_companies', 'read',  'all'),
    ('receptionist', 'insurance_companies', 'read',  'all'),
    ('accountant',   'insurance_companies', 'read',  'all'),
    ('owner',        'insurance_companies', 'write', 'all'),
    ('admin',        'insurance_companies', 'write', 'all'),
    ('accountant',   'insurance_companies', 'write', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
