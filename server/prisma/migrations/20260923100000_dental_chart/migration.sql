-- CreateEnum
CREATE TYPE "DentalChartType" AS ENUM ('adult', 'child');

-- CreateEnum
CREATE TYPE "ToothStatus" AS ENUM ('present', 'missing', 'implant', 'impacted', 'unerupted');

-- CreateEnum
CREATE TYPE "ToothConditionType" AS ENUM ('caries', 'fracture', 'abscess', 'periodontitis', 'erosion', 'other');

-- CreateEnum
CREATE TYPE "ToothConditionSeverity" AS ENUM ('mild', 'moderate', 'severe');

-- CreateEnum
CREATE TYPE "ToothConditionStatus" AS ENUM ('active', 'treated', 'monitoring');

-- CreateTable
CREATE TABLE "dental_charts" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "chart_type" "DentalChartType" NOT NULL DEFAULT 'adult',
    "notes" TEXT,
    "last_updated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dental_charts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tooth_records" (
    "id" UUID NOT NULL,
    "dental_chart_id" UUID NOT NULL,
    "tooth_number" INTEGER NOT NULL,
    "status" "ToothStatus" NOT NULL DEFAULT 'present',
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tooth_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tooth_conditions" (
    "id" UUID NOT NULL,
    "tooth_record_id" UUID NOT NULL,
    "encounter_id" UUID,
    "condition" "ToothConditionType" NOT NULL,
    "surfaces" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "severity" "ToothConditionSeverity" NOT NULL,
    "description" TEXT,
    "status" "ToothConditionStatus" NOT NULL DEFAULT 'active',
    "diagnosed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tooth_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tooth_procedures" (
    "id" UUID NOT NULL,
    "tooth_record_id" UUID NOT NULL,
    "procedure_id" UUID NOT NULL,
    "surfaces" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "material" VARCHAR(100),
    "shade" VARCHAR(20),
    "notes" TEXT,
    "performed_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tooth_procedures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dental_charts_patient_id_key" ON "dental_charts"("patient_id");

-- CreateIndex
CREATE INDEX "tooth_records_dental_chart_id_idx" ON "tooth_records"("dental_chart_id");

-- CreateIndex
CREATE UNIQUE INDEX "tooth_records_dental_chart_id_tooth_number_key" ON "tooth_records"("dental_chart_id", "tooth_number");

-- CreateIndex
CREATE INDEX "tooth_conditions_tooth_record_id_idx" ON "tooth_conditions"("tooth_record_id");

-- CreateIndex
CREATE INDEX "tooth_conditions_encounter_id_idx" ON "tooth_conditions"("encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "tooth_procedures_procedure_id_key" ON "tooth_procedures"("procedure_id");

-- CreateIndex
CREATE INDEX "tooth_procedures_tooth_record_id_idx" ON "tooth_procedures"("tooth_record_id");

-- AddForeignKey
ALTER TABLE "dental_charts" ADD CONSTRAINT "dental_charts_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tooth_records" ADD CONSTRAINT "tooth_records_dental_chart_id_fkey" FOREIGN KEY ("dental_chart_id") REFERENCES "dental_charts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_tooth_record_id_fkey" FOREIGN KEY ("tooth_record_id") REFERENCES "tooth_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tooth_procedures" ADD CONSTRAINT "tooth_procedures_tooth_record_id_fkey" FOREIGN KEY ("tooth_record_id") REFERENCES "tooth_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tooth_procedures" ADD CONSTRAINT "tooth_procedures_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

