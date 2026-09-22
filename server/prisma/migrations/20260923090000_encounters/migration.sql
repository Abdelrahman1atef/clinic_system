-- 009 encounters (spec §9 Module 5 — Visit/Encounter, §19 indexes, App. A typed enums)

CREATE TYPE "EncounterStatus" AS ENUM ('in_progress', 'completed', 'cancelled');
CREATE TYPE "DiagnosisType" AS ENUM ('primary', 'secondary');
CREATE TYPE "DiagnosisSeverity" AS ENUM ('mild', 'moderate', 'severe');
CREATE TYPE "ProcedureStatus" AS ENUM ('completed', 'cancelled');

CREATE TABLE "encounters" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "appointment_id" UUID,
    "patient_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "encounter_number" TEXT NOT NULL,
    "encounter_date" DATE NOT NULL,
    "start_time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "end_time" TIMESTAMP(3),
    "chief_complaint" TEXT,
    "clinical_notes" TEXT,
    "examination_notes" TEXT,
    "follow_up_needed" BOOLEAN NOT NULL DEFAULT false,
    "follow_up_date" DATE,
    "follow_up_notes" TEXT,
    "status" "EncounterStatus" NOT NULL DEFAULT 'in_progress',
    "cancel_reason" VARCHAR(500),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "encounters_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "diagnoses" (
    "id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "code" VARCHAR(32),
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "type" "DiagnosisType" NOT NULL DEFAULT 'secondary',
    "severity" "DiagnosisSeverity",
    "notes" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "diagnoses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "procedures" (
    "id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "service_id" UUID,
    "provider_id" UUID NOT NULL,
    "treatment_plan_id" UUID,
    "planned_procedure_id" UUID,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "tooth_number" INTEGER,
    "tooth_surface" TEXT[],
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "discount" DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    "total_price" DECIMAL(10,2) NOT NULL,
    "status" "ProcedureStatus" NOT NULL DEFAULT 'completed',
    "notes" TEXT,
    "performed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "procedures_pkey" PRIMARY KEY ("id")
);

-- Spec §9: human-readable, unique encounter numbers (ENC-00001).
CREATE UNIQUE INDEX "encounters_encounter_number_key" ON "encounters"("encounter_number");

-- Spec §9 rule 1 / §21 case 3: one active (non-cancelled) encounter per appointment; a race cannot
-- create two. Prisma sees this as a plain @@index([appointment_id]).
CREATE UNIQUE INDEX "encounters_appointment_active" ON "encounters" ("appointment_id") WHERE "status" <> 'cancelled';

-- Spec §19 indexes
CREATE INDEX "encounters_patient_id_encounter_date_idx" ON "encounters"("patient_id", "encounter_date");
CREATE INDEX "encounters_branch_id_encounter_date_idx" ON "encounters"("branch_id", "encounter_date");
CREATE INDEX "encounters_provider_id_status_idx" ON "encounters"("provider_id", "status");
CREATE INDEX "encounters_appointment_id_idx" ON "encounters"("appointment_id");
CREATE INDEX "diagnoses_encounter_id_idx" ON "diagnoses"("encounter_id");
CREATE INDEX "diagnoses_patient_id_idx" ON "diagnoses"("patient_id");
CREATE INDEX "procedures_encounter_id_idx" ON "procedures"("encounter_id");
CREATE INDEX "procedures_patient_id_idx" ON "procedures"("patient_id");
CREATE INDEX "procedures_service_id_idx" ON "procedures"("service_id");

ALTER TABLE "encounters" ADD CONSTRAINT "encounters_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "procedures" ADD CONSTRAINT "procedures_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
