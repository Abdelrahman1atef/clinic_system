-- 008 patient-timeline-duplicates (spec §7 rule 1 numbering, §19 patients indexes)

-- Trigram matching for the §19 (first_name, last_name) GIN index.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Spec §7 rule 1: configurable patient-number prefix per organisation.
ALTER TABLE "organizations" ADD COLUMN "patient_number_prefix" VARCHAR(6) NOT NULL DEFAULT 'P-';

-- Sequence-safe, per-organisation counters (replaces the row-count numbering of feature 001).
CREATE TABLE "sequence_counters" (
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sequence_counters_pkey" PRIMARY KEY ("organization_id","name")
);
ALTER TABLE "sequence_counters" ADD CONSTRAINT "sequence_counters_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed each organisation's patient counter from the highest existing number so numbering continues.
INSERT INTO "sequence_counters" ("organization_id", "name", "value")
SELECT b."organization_id", 'patients',
       COALESCE(MAX(NULLIF(regexp_replace(p."patient_number", '\D', '', 'g'), '')::int), 0)
FROM "branches" b
LEFT JOIN "patients" p ON p."branch_id" = b."id"
GROUP BY b."organization_id"
ON CONFLICT DO NOTHING;

-- Spec §19 indexes
CREATE INDEX "patients_branch_id_status_idx" ON "patients"("branch_id", "status");
CREATE INDEX "patients_phone_idx" ON "patients"("phone");
CREATE INDEX "patients_first_name_last_name_idx" ON "patients" USING GIN ("first_name" gin_trgm_ops, "last_name" gin_trgm_ops);
