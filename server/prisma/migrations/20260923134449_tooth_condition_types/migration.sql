-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ToothConditionType" ADD VALUE 'pulpitis';
ALTER TYPE "ToothConditionType" ADD VALUE 'pulp_necrosis';
ALTER TYPE "ToothConditionType" ADD VALUE 'periapical_lesion';
ALTER TYPE "ToothConditionType" ADD VALUE 'root_caries';
ALTER TYPE "ToothConditionType" ADD VALUE 'attrition';
ALTER TYPE "ToothConditionType" ADD VALUE 'abrasion';
ALTER TYPE "ToothConditionType" ADD VALUE 'abfraction';
ALTER TYPE "ToothConditionType" ADD VALUE 'calculus';
ALTER TYPE "ToothConditionType" ADD VALUE 'discoloration';
ALTER TYPE "ToothConditionType" ADD VALUE 'resorption';
ALTER TYPE "ToothConditionType" ADD VALUE 'retained_root';
