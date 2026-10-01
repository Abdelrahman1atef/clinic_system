-- CreateEnum
CREATE TYPE "GlucoseTiming" AS ENUM ('fasting', 'random');

-- CreateTable
CREATE TABLE "visit_intakes" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "appointment_id" UUID,
    "encounter_id" UUID,
    "systolic" SMALLINT,
    "diastolic" SMALLINT,
    "pulse" SMALLINT,
    "respiratory_rate" SMALLINT,
    "temperature" DECIMAL(3,1),
    "oxygen_saturation" SMALLINT,
    "blood_glucose" SMALLINT,
    "glucose_timing" "GlucoseTiming",
    "weight" DECIMAL(5,2),
    "height" DECIMAL(4,1),
    "notes" TEXT,
    "recorded_by" UUID NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "visit_intakes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "visit_intakes_appointment_id_key" ON "visit_intakes"("appointment_id");

-- CreateIndex
CREATE UNIQUE INDEX "visit_intakes_encounter_id_key" ON "visit_intakes"("encounter_id");

-- CreateIndex
CREATE INDEX "visit_intakes_patient_id_created_at_idx" ON "visit_intakes"("patient_id", "created_at");

-- CreateIndex
CREATE INDEX "encounters_branch_id_follow_up_needed_follow_up_date_idx" ON "encounters"("branch_id", "follow_up_needed", "follow_up_date");

-- AddForeignKey
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written (020 research R1, MVP v1.15 §9 VisitIntake): Prisma has no CHECK constraints.
-- An intake belongs to an appointment, an encounter or both.
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_parent_check" CHECK ("appointment_id" IS NOT NULL OR "encounter_id" IS NOT NULL);

-- Diastolic pressure is lower than systolic when both are recorded.
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_pressure_check" CHECK ("diastolic" IS NULL OR "systolic" IS NULL OR "diastolic" < "systolic");

-- The fasting / random mark exists only with a blood-sugar value.
ALTER TABLE "visit_intakes" ADD CONSTRAINT "visit_intakes_glucose_timing_check" CHECK ("glucose_timing" IS NULL OR "blood_glucose" IS NOT NULL);

-- DATA STEP (020 research R1): new permission pairs and their default system-role grants for every
-- existing organisation. Runs once per database; the pairs are new, so no administrator can have changed
-- them before. ON CONFLICT DO NOTHING keeps the step idempotent and never touches an existing grant.
-- Custom roles receive neither pair.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'encounters', 'record_intake'),
    (gen_random_uuid(), 'follow_ups', 'read')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner',        'encounters', 'record_intake', 'all'),
    ('admin',        'encounters', 'record_intake', 'all'),
    ('doctor',       'encounters', 'record_intake', 'own'),
    ('assistant',    'encounters', 'record_intake', 'all'),
    ('receptionist', 'encounters', 'record_intake', 'all'),
    ('owner',        'follow_ups', 'read',          'all'),
    ('admin',        'follow_ups', 'read',          'all'),
    ('doctor',       'follow_ups', 'read',          'own'),
    ('receptionist', 'follow_ups', 'read',          'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
