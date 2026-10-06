-- CreateEnum
CREATE TYPE "PerioExamType" AS ENUM ('initial', 're_evaluation', 'maintenance', 'custom');

-- CreateEnum
CREATE TYPE "ImplantPerioStatus" AS ENUM ('healthy', 'mucositis', 'peri_implantitis', 'treated');

-- CreateEnum
CREATE TYPE "GingivalPhenotype" AS ENUM ('thin', 'medium', 'thick');

-- CreateEnum
CREATE TYPE "PerioAssessmentStatus" AS ENUM ('suggested', 'confirmed');

-- CreateEnum
CREATE TYPE "PerioDiagnosis" AS ENUM ('health', 'gingivitis', 'periodontitis');

-- CreateEnum
CREATE TYPE "PerioStage" AS ENUM ('stage_1', 'stage_2', 'stage_3', 'stage_4');

-- CreateEnum
CREATE TYPE "PerioExtent" AS ENUM ('localized', 'generalized', 'molar_incisor');

-- CreateEnum
CREATE TYPE "PerioGrade" AS ENUM ('grade_a', 'grade_b', 'grade_c');

-- CreateEnum
CREATE TYPE "SmokingStatus" AS ENUM ('none', 'under_10', 'ten_or_more');

-- CreateEnum
CREATE TYPE "DiabetesStatus" AS ENUM ('none', 'hba1c_under_7', 'hba1c_7_or_more');

-- AlterTable
ALTER TABLE "perio_exams" ADD COLUMN     "exam_type" "PerioExamType" NOT NULL DEFAULT 'initial',
ADD COLUMN     "exam_type_label" VARCHAR(60),
ADD COLUMN     "indices" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "perio_sites" ADD COLUMN     "gingival_index" SMALLINT,
ADD COLUMN     "mbi" SMALLINT,
ADD COLUMN     "mpi" SMALLINT,
ADD COLUMN     "plaque" BOOLEAN,
ADD COLUMN     "plaque_index" SMALLINT;

-- AlterTable
ALTER TABLE "perio_tooth_readings" ADD COLUMN     "cej_visible_b" BOOLEAN,
ADD COLUMN     "cej_visible_l" BOOLEAN,
ADD COLUMN     "copied_layers" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "implant_status" "ImplantPerioStatus",
ADD COLUMN     "ktw_b" SMALLINT,
ADD COLUMN     "ktw_l" SMALLINT,
ADD COLUMN     "miller_b" SMALLINT,
ADD COLUMN     "miller_l" SMALLINT,
ADD COLUMN     "phenotype" "GingivalPhenotype",
ADD COLUMN     "step_b" BOOLEAN,
ADD COLUMN     "step_l" BOOLEAN;

-- CreateTable
CREATE TABLE "perio_assessments" (
    "id" UUID NOT NULL,
    "perio_exam_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "status" "PerioAssessmentStatus" NOT NULL DEFAULT 'suggested',
    "suggested" JSONB NOT NULL,
    "diagnosis" "PerioDiagnosis",
    "stage" "PerioStage",
    "extent" "PerioExtent",
    "grade" "PerioGrade",
    "override_reasons" JSONB,
    "smoking" "SmokingStatus",
    "diabetes" "DiabetesStatus",
    "hba1c" DECIMAL(4,1),
    "hba1c_date" DATE,
    "teeth_lost_perio" SMALLINT,
    "bone_loss_pct" SMALLINT,
    "recall_interval_months" SMALLINT,
    "next_recall_date" DATE,
    "confirmed_at" TIMESTAMP(3),
    "confirmed_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "perio_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "microbiology_samples" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "sample_date" DATE NOT NULL,
    "sites" VARCHAR(200),
    "laboratory" VARCHAR(120),
    "counts" JSONB NOT NULL,
    "notes" TEXT,
    "recorded_by" UUID NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "microbiology_samples_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "perio_assessments_perio_exam_id_key" ON "perio_assessments"("perio_exam_id");

-- CreateIndex
CREATE INDEX "perio_assessments_branch_id_next_recall_date_idx" ON "perio_assessments"("branch_id", "next_recall_date");

-- CreateIndex
CREATE INDEX "perio_assessments_patient_id_created_at_idx" ON "perio_assessments"("patient_id", "created_at");

-- CreateIndex
CREATE INDEX "microbiology_samples_patient_id_sample_date_idx" ON "microbiology_samples"("patient_id", "sample_date");

-- AddForeignKey
ALTER TABLE "perio_assessments" ADD CONSTRAINT "perio_assessments_perio_exam_id_fkey" FOREIGN KEY ("perio_exam_id") REFERENCES "perio_exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_assessments" ADD CONSTRAINT "perio_assessments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_assessments" ADD CONSTRAINT "perio_assessments_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_assessments" ADD CONSTRAINT "perio_assessments_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "microbiology_samples" ADD CONSTRAINT "microbiology_samples_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "microbiology_samples" ADD CONSTRAINT "microbiology_samples_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "microbiology_samples" ADD CONSTRAINT "microbiology_samples_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (021 data-model Migration 3): the index sets of an exam and the copied layers of a reading are never
-- NULL — an empty list when there are none (the DEFAULT already filled the existing rows).
ALTER TABLE "perio_exams" ALTER COLUMN "indices" SET NOT NULL;
ALTER TABLE "perio_tooth_readings" ALTER COLUMN "copied_layers" SET NOT NULL;

-- Hand-written CHECKs (Prisma has no CHECK constraints). The validators and services refuse the same values first.

-- MVP v1.16 §10 rule P14: a custom exam is named by its label; the other types carry none.
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_exam_type_label_check" CHECK (
    ("exam_type"::text = 'custom') = ("exam_type_label" IS NOT NULL AND btrim("exam_type_label") <> '')
);

-- Rule P10: `indices` lists index sets only.
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_indices_check" CHECK (
    "indices" <@ ARRAY['plaque', 'pi_gi', 'implant_indices', 'recession']::TEXT[]
);

-- Rule P12: keratinised tissue width 0-15 mm and Miller class 1-4, per side.
ALTER TABLE "perio_tooth_readings" ADD CONSTRAINT "perio_tooth_readings_ktw_check" CHECK (
    ("ktw_b" IS NULL OR "ktw_b" BETWEEN 0 AND 15) AND ("ktw_l" IS NULL OR "ktw_l" BETWEEN 0 AND 15)
);
ALTER TABLE "perio_tooth_readings" ADD CONSTRAINT "perio_tooth_readings_miller_check" CHECK (
    ("miller_b" IS NULL OR "miller_b" BETWEEN 1 AND 4) AND ("miller_l" IS NULL OR "miller_l" BETWEEN 1 AND 4)
);

-- Rule P18: the layers that can be copied from an earlier exam.
ALTER TABLE "perio_tooth_readings" ADD CONSTRAINT "perio_tooth_readings_copied_layers_check" CHECK (
    "copied_layers" <@ ARRAY['skipped', 'mobility', 'furcation', 'pd', 'gm', 'bleeding', 'plaque']::TEXT[]
);

-- Rule P10: plaque index, gingival index and Mombelli's mPI / mBI are 0-3. Rule P13 (mPI / mBI and the implant status
-- on implant readings only) is checked by the service: a reading's implant flag can change after values were recorded.
ALTER TABLE "perio_sites" ADD CONSTRAINT "perio_sites_indices_check" CHECK (
    ("plaque_index" IS NULL OR "plaque_index" BETWEEN 0 AND 3)
    AND ("gingival_index" IS NULL OR "gingival_index" BETWEEN 0 AND 3)
    AND ("mpi" IS NULL OR "mpi" BETWEEN 0 AND 3)
    AND ("mbi" IS NULL OR "mbi" BETWEEN 0 AND 3)
);

-- Rules P19/P20: the risk factors and the recall interval of an assessment.
ALTER TABLE "perio_assessments" ADD CONSTRAINT "perio_assessments_ranges_check" CHECK (
    ("hba1c" IS NULL OR "hba1c" BETWEEN 3.0 AND 20.0)
    AND ("teeth_lost_perio" IS NULL OR "teeth_lost_perio" BETWEEN 0 AND 32)
    AND ("bone_loss_pct" IS NULL OR "bone_loss_pct" BETWEEN 0 AND 100)
    AND ("recall_interval_months" IS NULL OR "recall_interval_months" IN (3, 4, 6, 9, 12))
);

-- §18 Periodontal Assessment: a confirmed assessment has a diagnosis and its confirmation time, and a confirmed
-- periodontitis its stage, extent and grade. (Reopening the exam returns it to suggested with the values kept.)
ALTER TABLE "perio_assessments" ADD CONSTRAINT "perio_assessments_confirmed_check" CHECK (
    "status"::text <> 'confirmed'
    OR (
        "diagnosis" IS NOT NULL AND "confirmed_at" IS NOT NULL
        AND ("diagnosis"::text <> 'periodontitis' OR ("stage" IS NOT NULL AND "extent" IS NOT NULL AND "grade" IS NOT NULL))
    )
);

-- The suggestion and the override reasons are JSON objects.
ALTER TABLE "perio_assessments" ADD CONSTRAINT "perio_assessments_json_check" CHECK (
    jsonb_typeof("suggested") = 'object' AND ("override_reasons" IS NULL OR jsonb_typeof("override_reasons") = 'object')
);

-- Rule P23: the counts are one JSON object keyed by panel code (keys and 0-9 values are checked by the service).
ALTER TABLE "microbiology_samples" ADD CONSTRAINT "microbiology_samples_counts_check" CHECK (jsonb_typeof("counts") = 'object');

-- DATA STEP (021 research R1, MVP v1.16 §20 note): the Perio Chart *Analyze* pair (Owner, Admin, Doctor) and the
-- Microbiology *Read* / *Write* pairs (Owner, Admin, Doctor, Assistant) with their default system-role grants for every
-- existing organisation ("existing organisations' system roles receive the default grants of the new rows once, on
-- upgrade; custom roles receive none"). Runs once per database; the pairs are new, so no administrator can have
-- changed them before. ON CONFLICT DO NOTHING keeps the step idempotent and never touches an existing grant.
-- This step stays last in the file (tests/migrations/perio-depth-grants.test.ts).
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'perio_chart', 'analyze'),
    (gen_random_uuid(), 'microbiology', 'read'),
    (gen_random_uuid(), 'microbiology', 'write')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner',     'perio_chart',  'analyze', 'all'),
    ('admin',     'perio_chart',  'analyze', 'all'),
    ('doctor',    'perio_chart',  'analyze', 'all'),
    ('owner',     'microbiology', 'read',    'all'),
    ('admin',     'microbiology', 'read',    'all'),
    ('doctor',    'microbiology', 'read',    'all'),
    ('assistant', 'microbiology', 'read',    'all'),
    ('owner',     'microbiology', 'write',   'all'),
    ('admin',     'microbiology', 'write',   'all'),
    ('doctor',    'microbiology', 'write',   'all'),
    ('assistant', 'microbiology', 'write',   'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
