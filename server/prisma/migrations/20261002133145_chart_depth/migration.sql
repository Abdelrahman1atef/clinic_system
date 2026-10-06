-- CreateEnum
CREATE TYPE "ToothConditionDetail" AS ENUM ('reversible', 'irreversible', 'symptomatic_apical_periodontitis', 'asymptomatic_apical_periodontitis', 'condensing_osteitis', 'acute_apical', 'chronic_apical', 'internal', 'external_cervical', 'tetracycline', 'fluorosis', 'non_vital', 'extrinsic', 'other_cause', 'active', 'arrested', 'active_cavitated', 'marginal', 'fracture', 'wear');

-- CreateEnum
CREATE TYPE "PeriapicalLesionType" AS ENUM ('granuloma', 'cyst', 'abscess');

-- CreateEnum
CREATE TYPE "DentalMaterial" AS ENUM ('amalgam', 'composite', 'glass_ionomer', 'temporary', 'lithium_disilicate', 'gold', 'zirconia', 'metal', 'metal_ceramic', 'telescopic', 'fibre', 'acrylic', 'metal_framework');

-- CreateEnum
CREATE TYPE "MissingToothDetail" AS ENUM ('fresh_socket', 'closed_gap');

-- CreateEnum
CREATE TYPE "OrthoAppliance" AS ENUM ('bracket', 'band');

-- CreateEnum
CREATE TYPE "OrthoDrift" AS ENUM ('mesial', 'distal');

-- CreateEnum
CREATE TYPE "OrthoVertical" AS ENUM ('extrusion', 'intrusion');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DentalProcedureKind" ADD VALUE 'crown_preparation';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'endo_dressing';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'root_filling_incomplete';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'apicoectomy';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'removable_partial_denture';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'removable_full_denture';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'healing_abutment';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'locator_attachment';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'bar_attachment';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'locator_overdenture';
ALTER TYPE "DentalProcedureKind" ADD VALUE 'bar_overdenture';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ToothConditionType" ADD VALUE 'crown_margin_leakage';
ALTER TYPE "ToothConditionType" ADD VALUE 'filling_defect';
ALTER TYPE "ToothConditionType" ADD VALUE 'open_contact';
ALTER TYPE "ToothConditionType" ADD VALUE 'peri_implant_mucositis';
ALTER TYPE "ToothConditionType" ADD VALUE 'peri_implantitis';

-- AlterTable
ALTER TABLE "tooth_conditions" ADD COLUMN     "detail" "ToothConditionDetail",
ADD COLUMN     "lesion_type" "PeriapicalLesionType",
ADD COLUMN     "secondary" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "surface_details" JSONB,
ADD COLUMN     "under_crown" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "tooth_procedures" ADD COLUMN     "covered_teeth" SMALLINT[] DEFAULT ARRAY[]::SMALLINT[],
ADD COLUMN     "material_code" "DentalMaterial",
ADD COLUMN     "parapulpal_pin" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "tooth_records" ADD COLUMN     "missing_detail" "MissingToothDetail",
ADD COLUMN     "mobility" SMALLINT,
ADD COLUMN     "mobility_recorded_at" TIMESTAMP(3),
ADD COLUMN     "mobility_recorded_by" UUID,
ADD COLUMN     "ortho_appliance" "OrthoAppliance",
ADD COLUMN     "ortho_drift" "OrthoDrift",
ADD COLUMN     "ortho_rotated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ortho_vertical" "OrthoVertical";

-- AddForeignKey
ALTER TABLE "tooth_records" ADD CONSTRAINT "tooth_records_mobility_recorded_by_fkey" FOREIGN KEY ("mobility_recorded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written (021 data-model Migration 2): `covered_teeth` is never NULL — an empty list for every kind that covers no
-- other teeth (the DEFAULT already filled the existing rows).
ALTER TABLE "tooth_procedures" ALTER COLUMN "covered_teeth" SET NOT NULL;

-- Hand-written CHECKs (Prisma has no CHECK constraints). Enum values added above cannot be used in the transaction
-- that adds them, so every comparison goes through the text form of the column.

-- MVP v1.16 §10 rule 17: chart mobility is 0-3.
ALTER TABLE "tooth_records" ADD CONSTRAINT "tooth_records_mobility_check" CHECK ("mobility" IS NULL OR "mobility" BETWEEN 0 AND 3);

-- §10 rule 14 and *Condition Details*: the detail each condition type allows (table A.1 of shared/dental-rules.ts, which
-- refuses the same values per field before they reach the database). A condition's type never changes after it is recorded.
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_detail_check" CHECK (
    "detail" IS NULL
    OR ("condition"::text = 'pulpitis' AND "detail"::text IN ('reversible', 'irreversible'))
    OR ("condition"::text = 'periapical_lesion' AND "detail"::text IN ('symptomatic_apical_periodontitis', 'asymptomatic_apical_periodontitis', 'condensing_osteitis'))
    OR ("condition"::text = 'abscess' AND "detail"::text IN ('acute_apical', 'chronic_apical'))
    OR ("condition"::text = 'resorption' AND "detail"::text IN ('internal', 'external_cervical'))
    OR ("condition"::text = 'discoloration' AND "detail"::text IN ('tetracycline', 'fluorosis', 'non_vital', 'extrinsic', 'other_cause'))
    OR ("condition"::text = 'root_caries' AND "detail"::text IN ('active', 'arrested', 'active_cavitated'))
    OR ("condition"::text = 'filling_defect' AND "detail"::text IN ('marginal', 'fracture', 'wear'))
);

-- The lesion type belongs to a periapical lesion only.
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_lesion_type_check" CHECK ("lesion_type" IS NULL OR "condition"::text = 'periapical_lesion');

-- Per-surface ICDAS / radiographic depth and the secondary / under-crown flags belong to caries only; the surface
-- details are one JSON object keyed by surface.
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_caries_detail_check" CHECK (
    "condition"::text = 'caries' OR ("surface_details" IS NULL AND NOT "secondary" AND NOT "under_crown")
);
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_surface_details_check" CHECK ("surface_details" IS NULL OR jsonb_typeof("surface_details") = 'object');
