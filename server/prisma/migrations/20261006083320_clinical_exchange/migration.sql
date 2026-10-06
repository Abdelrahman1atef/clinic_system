-- CreateEnum
CREATE TYPE "ClinicalImportStatus" AS ENUM ('previewed', 'applied', 'discarded');

-- CreateEnum
CREATE TYPE "ClinicalImportFormat" AS ENUM ('fhir_r4');

-- DropForeignKey
ALTER TABLE "tooth_procedures" DROP CONSTRAINT "tooth_procedures_procedure_id_fkey";

-- AlterTable
ALTER TABLE "perio_exams" ADD COLUMN     "clinical_import_id" UUID;

-- AlterTable
ALTER TABLE "tooth_conditions" ADD COLUMN     "clinical_import_id" UUID;

-- AlterTable
ALTER TABLE "tooth_procedures" ADD COLUMN     "clinical_import_id" UUID,
ALTER COLUMN "procedure_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "clinical_imports" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "imported_by" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "format" "ClinicalImportFormat" NOT NULL,
    "status" "ClinicalImportStatus" NOT NULL DEFAULT 'previewed',
    "items" JSONB NOT NULL,
    "patient_mismatch" BOOLEAN NOT NULL DEFAULT false,
    "applied_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clinical_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clinical_imports_patient_id_created_at_idx" ON "clinical_imports"("patient_id", "created_at");

-- AddForeignKey
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_clinical_import_id_fkey" FOREIGN KEY ("clinical_import_id") REFERENCES "clinical_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tooth_procedures" ADD CONSTRAINT "tooth_procedures_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tooth_procedures" ADD CONSTRAINT "tooth_procedures_clinical_import_id_fkey" FOREIGN KEY ("clinical_import_id") REFERENCES "clinical_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "perio_exams" ADD CONSTRAINT "perio_exams_clinical_import_id_fkey" FOREIGN KEY ("clinical_import_id") REFERENCES "clinical_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_imports" ADD CONSTRAINT "clinical_imports_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_imports" ADD CONSTRAINT "clinical_imports_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_imports" ADD CONSTRAINT "clinical_imports_imported_by_fkey" FOREIGN KEY ("imported_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (021 US14 research, MVP v1.16 §13 Module 14): a tooth procedure row has a linked service
-- Procedure, or it came from an applied clinical import, or both.
ALTER TABLE "tooth_procedures" ADD CONSTRAINT "tooth_procedures_source_check" CHECK ("procedure_id" IS NOT NULL OR "clinical_import_id" IS NOT NULL);

-- DATA STEP (021 US14 research, MVP v1.16 §20): the clinical data exchange pairs (Export, Export anonymised,
-- Export cohort, Import) and their default system-role grants for every existing organisation ("existing
-- organisations' system roles receive the default grants of the new rows once, on upgrade; custom roles receive
-- none"). Runs once per database; the pairs are new, so no administrator can have changed them before.
-- ON CONFLICT DO NOTHING keeps the step idempotent and never touches an existing grant.
-- This step stays last in the file (tests/migrations/clinical-exchange-grants.test.ts).
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'clinical_data', 'export'),
    (gen_random_uuid(), 'clinical_data', 'export_anonymised'),
    (gen_random_uuid(), 'clinical_data', 'export_cohort'),
    (gen_random_uuid(), 'clinical_data', 'import')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner', 'clinical_data', 'export',            'all'),
    ('admin', 'clinical_data', 'export',            'all'),
    ('owner', 'clinical_data', 'export_anonymised',  'all'),
    ('admin', 'clinical_data', 'export_anonymised',  'all'),
    ('doctor','clinical_data', 'export_anonymised',  'own'),
    ('owner', 'clinical_data', 'export_cohort',      'all'),
    ('admin', 'clinical_data', 'export_cohort',      'all'),
    ('owner', 'clinical_data', 'import',             'all'),
    ('admin', 'clinical_data', 'import',             'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
