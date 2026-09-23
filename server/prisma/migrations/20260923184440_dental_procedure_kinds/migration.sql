-- CreateEnum
CREATE TYPE "DentalProcedureKind" AS ENUM ('filling', 'sealant', 'crown', 'veneer', 'inlay_onlay', 'root_canal', 'post_core', 'extraction', 'implant', 'bridge_abutment', 'bridge_pontic', 'scaling', 'other');

-- AlterTable
ALTER TABLE "services" ADD COLUMN     "dental_kind" "DentalProcedureKind";

-- AlterTable
ALTER TABLE "tooth_procedures" ADD COLUMN     "kind" "DentalProcedureKind" NOT NULL DEFAULT 'other';

-- Data (spec 010 FR-034/FR-040, research R30): give the default seeded services their kind, then
-- back-fill existing tooth procedures from their service. Tooth statuses are deliberately untouched.
UPDATE "services"
SET "dental_kind" = (CASE "name"
    WHEN 'Dental cleaning (scaling)' THEN 'scaling'
    WHEN 'Composite filling' THEN 'filling'
    WHEN 'Root canal treatment (anterior)' THEN 'root_canal'
    WHEN 'Root canal treatment (molar)' THEN 'root_canal'
    WHEN 'Tooth extraction (simple)' THEN 'extraction'
    WHEN 'Surgical extraction' THEN 'extraction'
  END)::"DentalProcedureKind"
WHERE "dental_kind" IS NULL
  AND "name" IN ('Dental cleaning (scaling)', 'Composite filling', 'Root canal treatment (anterior)',
                 'Root canal treatment (molar)', 'Tooth extraction (simple)', 'Surgical extraction');

UPDATE "tooth_procedures" tp
SET "kind" = s."dental_kind"
FROM "procedures" p
JOIN "services" s ON s."id" = p."service_id"
WHERE tp."procedure_id" = p."id"
  AND s."dental_kind" IS NOT NULL
  AND tp."kind" = 'other';
