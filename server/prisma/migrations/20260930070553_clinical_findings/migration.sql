-- CreateEnum
CREATE TYPE "ClinicalFindingKind" AS ENUM ('diagnosis', 'symptom', 'sign', 'chronic_condition');

-- CreateEnum
CREATE TYPE "DiagnosisCertainty" AS ENUM ('suspected', 'provisional', 'confirmed');

-- CreateEnum
CREATE TYPE "ClinicalCodeSystem" AS ENUM ('icd10_cm', 'local');

-- AlterTable
ALTER TABLE "diagnoses" ADD COLUMN     "catalog_item_id" UUID,
ADD COLUMN     "certainty" "DiagnosisCertainty",
ADD COLUMN     "kind" "ClinicalFindingKind" NOT NULL DEFAULT 'diagnosis',
ADD COLUMN     "name_ar" VARCHAR(255),
ADD COLUMN     "tooth_numbers" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ALTER COLUMN "type" DROP NOT NULL,
ALTER COLUMN "type" DROP DEFAULT;

-- CreateTable
CREATE TABLE "clinical_catalog_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "seed_key" VARCHAR(64),
    "kind" "ClinicalFindingKind" NOT NULL,
    "code_system" "ClinicalCodeSystem" NOT NULL,
    "code" VARCHAR(32),
    "name" VARCHAR(255) NOT NULL,
    "name_ar" VARCHAR(255) NOT NULL,
    "synonyms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "search_text" TEXT NOT NULL DEFAULT '',
    "dental_condition" "ToothConditionType",
    "tooth_status" "ToothStatus",
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clinical_catalog_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clinical_catalog_items_organization_id_kind_is_active_idx" ON "clinical_catalog_items"("organization_id", "kind", "is_active");

-- CreateIndex
CREATE INDEX "clinical_catalog_items_search_text_idx" ON "clinical_catalog_items" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "clinical_catalog_items_organization_id_code_system_code_key" ON "clinical_catalog_items"("organization_id", "code_system", "code");

-- CreateIndex
CREATE UNIQUE INDEX "clinical_catalog_items_organization_id_seed_key_key" ON "clinical_catalog_items"("organization_id", "seed_key");

-- CreateIndex
CREATE INDEX "diagnoses_catalog_item_id_created_at_idx" ON "diagnoses"("catalog_item_id", "created_at");

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "clinical_catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_catalog_items" ADD CONSTRAINT "clinical_catalog_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- DATA STEP (017 research R2): new permission pairs and their default system-role grants for every
-- existing organisation. Runs once per database; the pairs are new, so no administrator can have changed
-- them before (FR-006). ON CONFLICT DO NOTHING keeps the step idempotent and never touches an existing grant.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'clinical_catalog', 'read'),
    (gen_random_uuid(), 'clinical_catalog', 'write'),
    (gen_random_uuid(), 'encounters', 'record_findings')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner',     'clinical_catalog', 'read',            'all'),
    ('admin',     'clinical_catalog', 'read',            'all'),
    ('doctor',    'clinical_catalog', 'read',            'all'),
    ('assistant', 'clinical_catalog', 'read',            'all'),
    ('owner',     'clinical_catalog', 'write',           'all'),
    ('admin',     'clinical_catalog', 'write',           'all'),
    ('owner',     'encounters',       'record_findings', 'all'),
    ('admin',     'encounters',       'record_findings', 'all'),
    ('doctor',    'encounters',       'record_findings', 'own'),
    ('assistant', 'encounters',       'record_findings', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
