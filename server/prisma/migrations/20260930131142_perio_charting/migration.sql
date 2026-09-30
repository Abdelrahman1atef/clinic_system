-- CreateEnum
CREATE TYPE "PerioExamStatus" AS ENUM ('draft', 'completed');

-- CreateEnum
CREATE TYPE "PerioSiteCode" AS ENUM ('mb', 'b', 'db', 'ml', 'l', 'dl');

-- CreateTable
CREATE TABLE "perio_exams" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "encounter_id" UUID,
    "examiner_id" UUID NOT NULL,
    "exam_date" DATE NOT NULL,
    "status" "PerioExamStatus" NOT NULL DEFAULT 'draft',
    "notes" TEXT,
    "summary" JSONB,
    "completed_at" TIMESTAMP(3),
    "completed_by" UUID,
    "was_completed" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "perio_exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perio_tooth_readings" (
    "id" UUID NOT NULL,
    "perio_exam_id" UUID NOT NULL,
    "tooth_number" SMALLINT NOT NULL,
    "skipped" BOOLEAN NOT NULL DEFAULT false,
    "implant" BOOLEAN NOT NULL DEFAULT false,
    "mobility" SMALLINT,
    "furcation_b" SMALLINT,
    "furcation_l" SMALLINT,
    "furcation_m" SMALLINT,
    "furcation_d" SMALLINT,
    "notes" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "perio_tooth_readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "perio_sites" (
    "id" UUID NOT NULL,
    "tooth_reading_id" UUID NOT NULL,
    "site" "PerioSiteCode" NOT NULL,
    "probing_depth" SMALLINT,
    "gingival_margin" SMALLINT,
    "bleeding" BOOLEAN NOT NULL DEFAULT false,
    "suppuration" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "perio_sites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "perio_exams_patient_id_exam_date_idx" ON "perio_exams"("patient_id", "exam_date");

-- CreateIndex
CREATE INDEX "perio_exams_encounter_id_idx" ON "perio_exams"("encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "perio_tooth_readings_perio_exam_id_tooth_number_key" ON "perio_tooth_readings"("perio_exam_id", "tooth_number");

-- CreateIndex
CREATE UNIQUE INDEX "perio_sites_tooth_reading_id_site_key" ON "perio_sites"("tooth_reading_id", "site");

-- AddForeignKey
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_examiner_id_fkey" FOREIGN KEY ("examiner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_completed_by_fkey" FOREIGN KEY ("completed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_tooth_readings" ADD CONSTRAINT "perio_tooth_readings_perio_exam_id_fkey" FOREIGN KEY ("perio_exam_id") REFERENCES "perio_exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_sites" ADD CONSTRAINT "perio_sites_tooth_reading_id_fkey" FOREIGN KEY ("tooth_reading_id") REFERENCES "perio_tooth_readings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- DATA STEP (019 research R1): new permission pairs and their default system-role grants for every
-- existing organisation. Runs once per database; the pairs are new, so no administrator can have changed
-- them before. ON CONFLICT DO NOTHING keeps the step idempotent and never touches an existing grant.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'perio_chart', 'read'),
    (gen_random_uuid(), 'perio_chart', 'write'),
    (gen_random_uuid(), 'perio_chart', 'reopen')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner',     'perio_chart', 'read',   'all'),
    ('admin',     'perio_chart', 'read',   'all'),
    ('doctor',    'perio_chart', 'read',   'all'),
    ('assistant', 'perio_chart', 'read',   'all'),
    ('owner',     'perio_chart', 'write',  'all'),
    ('admin',     'perio_chart', 'write',  'all'),
    ('doctor',    'perio_chart', 'write',  'all'),
    ('assistant', 'perio_chart', 'write',  'all'),
    ('owner',     'perio_chart', 'reopen', 'all'),
    ('admin',     'perio_chart', 'reopen', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
