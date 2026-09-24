-- CreateEnum
CREATE TYPE "TreatmentPlanStatus" AS ENUM ('draft', 'presented', 'accepted', 'in_progress', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "TreatmentPhaseStatus" AS ENUM ('pending', 'in_progress', 'completed');

-- CreateEnum
CREATE TYPE "PlannedProcedureStatus" AS ENUM ('planned', 'scheduled', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "AcknowledgmentMethod" AS ENUM ('verbal', 'signed');

-- CreateTable
CREATE TABLE "treatment_plans" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "encounter_id" UUID,
    "plan_number" VARCHAR(20) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "status" "TreatmentPlanStatus" NOT NULL DEFAULT 'draft',
    "total_estimated" DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    "total_discount" DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    "total_final" DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    "notes" TEXT,
    "presented_at" TIMESTAMP(3),
    "accepted_at" TIMESTAMP(3),
    "acknowledgment_method" "AcknowledgmentMethod",
    "acknowledgment_note" TEXT,
    "completed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "amends_plan_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "treatment_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_phases" (
    "id" UUID NOT NULL,
    "treatment_plan_id" UUID NOT NULL,
    "phase_number" INTEGER NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "status" "TreatmentPhaseStatus" NOT NULL DEFAULT 'pending',
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "treatment_phases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "planned_procedures" (
    "id" UUID NOT NULL,
    "treatment_phase_id" UUID NOT NULL,
    "service_id" UUID,
    "provider_id" UUID,
    "tooth_number" INTEGER,
    "tooth_surfaces" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dental_kind" "DentalProcedureKind",
    "name" VARCHAR(255) NOT NULL,
    "estimated_price" DECIMAL(10,2) NOT NULL,
    "discount" DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    "final_price" DECIMAL(10,2) NOT NULL,
    "status" "PlannedProcedureStatus" NOT NULL DEFAULT 'planned',
    "scheduled_date" DATE,
    "completed_date" DATE,
    "procedure_id" UUID,
    "notes" TEXT,
    "sort_order" INTEGER NOT NULL,
    "source_planned_procedure_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "planned_procedures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "treatment_plans_plan_number_key" ON "treatment_plans"("plan_number");

-- CreateIndex
CREATE INDEX "treatment_plans_patient_id_status_idx" ON "treatment_plans"("patient_id", "status");

-- CreateIndex
CREATE INDEX "treatment_plans_branch_id_status_created_at_idx" ON "treatment_plans"("branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "treatment_plans_amends_plan_id_idx" ON "treatment_plans"("amends_plan_id");

-- CreateIndex
CREATE INDEX "treatment_plans_provider_id_idx" ON "treatment_plans"("provider_id");

-- CreateIndex
CREATE INDEX "treatment_phases_treatment_plan_id_sort_order_idx" ON "treatment_phases"("treatment_plan_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "planned_procedures_procedure_id_key" ON "planned_procedures"("procedure_id");

-- CreateIndex
CREATE INDEX "planned_procedures_treatment_phase_id_sort_order_idx" ON "planned_procedures"("treatment_phase_id", "sort_order");

-- CreateIndex
CREATE INDEX "procedures_treatment_plan_id_idx" ON "procedures"("treatment_plan_id");

-- CreateIndex
CREATE INDEX "procedures_planned_procedure_id_idx" ON "procedures"("planned_procedure_id");

-- Data fixup (research R3): no plan rows can exist before this migration, so any value stored in
-- these reserved columns since 009 is dangling and must be cleared before the FKs below are added.
UPDATE "procedures" SET "treatment_plan_id" = NULL, "planned_procedure_id" = NULL;

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_planned_procedure_id_fkey" FOREIGN KEY ("planned_procedure_id") REFERENCES "planned_procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_amends_plan_id_fkey" FOREIGN KEY ("amends_plan_id") REFERENCES "treatment_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_phases" ADD CONSTRAINT "treatment_phases_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planned_procedures" ADD CONSTRAINT "planned_procedures_treatment_phase_id_fkey" FOREIGN KEY ("treatment_phase_id") REFERENCES "treatment_phases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planned_procedures" ADD CONSTRAINT "planned_procedures_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planned_procedures" ADD CONSTRAINT "planned_procedures_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planned_procedures" ADD CONSTRAINT "planned_procedures_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planned_procedures" ADD CONSTRAINT "planned_procedures_source_planned_procedure_id_fkey" FOREIGN KEY ("source_planned_procedure_id") REFERENCES "planned_procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;
