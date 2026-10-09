-- CreateEnum
CREATE TYPE "PatientImportStatus" AS ENUM ('previewed', 'applying', 'applied', 'discarded', 'undone', 'failed');

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "import_id" UUID,
ADD COLUMN     "previous_file_number" VARCHAR(50);

-- CreateTable
CREATE TABLE "patient_imports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "status" "PatientImportStatus" NOT NULL DEFAULT 'previewed',
    "total_rows" INTEGER NOT NULL,
    "ready_count" INTEGER NOT NULL DEFAULT 0,
    "incomplete_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "refused_count" INTEGER NOT NULL DEFAULT 0,
    "created_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "removed_count" INTEGER NOT NULL DEFAULT 0,
    "kept_count" INTEGER NOT NULL DEFAULT 0,
    "ignored_columns" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rows" JSONB,
    "created_by" UUID NOT NULL,
    "applied_by" UUID,
    "undone_by" UUID,
    "applied_at" TIMESTAMP(3),
    "undone_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "patient_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_imports_organization_id_created_at_idx" ON "patient_imports"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "patient_imports_status_expires_at_idx" ON "patient_imports"("status", "expires_at");

-- CreateIndex
CREATE INDEX "patients_import_id_idx" ON "patients"("import_id");

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "patient_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_imports" ADD CONSTRAINT "patient_imports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_imports" ADD CONSTRAINT "patient_imports_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_imports" ADD CONSTRAINT "patient_imports_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_imports" ADD CONSTRAINT "patient_imports_applied_by_fkey" FOREIGN KEY ("applied_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_imports" ADD CONSTRAINT "patient_imports_undone_by_fkey" FOREIGN KEY ("undone_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written (026 §7 rule 14, §19 v1.21): exact, case-insensitive search by the clinic's old file number,
-- scoped per organisation. Prisma has no expression-index syntax, so this is written directly.
CREATE INDEX "patients_org_previous_file_number_idx" ON "patients" ("organization_id", lower("previous_file_number"));

-- DATA STEP (026 D21, FR-043): the new permission pair and its default system-role grants for every existing
-- organisation, following the 20261001113728_visit_intake pattern exactly. Runs once per database; ON CONFLICT DO
-- NOTHING keeps it idempotent and never touches an existing grant. Custom roles receive nothing.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'patients', 'import')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner', 'patients', 'import', 'all'),
    ('admin', 'patients', 'import', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

