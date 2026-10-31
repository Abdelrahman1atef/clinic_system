-- MVP v1.56 §8, §9, §11 (feature 056, treatment sessions; owner decisions 2026-10-30 #4, #7, #10, #11): additive columns + one data step.
-- Rollback: prisma/rollback/20261031100100_treatment_sessions.sql.
ALTER TABLE "treatment_plans" ADD COLUMN "expected_session_count" SMALLINT;
ALTER TABLE "treatment_plans" ADD COLUMN "session_count_reason" TEXT;
ALTER TABLE "treatment_plans" ADD COLUMN "session_count_changed_at" TIMESTAMP(3);
ALTER TABLE "treatment_plans" ADD COLUMN "session_count_changed_by" UUID;
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_expected_session_count_check" CHECK ("expected_session_count" IS NULL OR "expected_session_count" BETWEEN 1 AND 50);

ALTER TABLE "appointments" ADD COLUMN "treatment_plan_id" UUID;
ALTER TABLE "encounters" ADD COLUMN "treatment_plan_id" UUID;
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "appointments_treatment_plan_id_idx" ON "appointments" ("treatment_plan_id");
CREATE INDEX "encounters_treatment_plan_id_idx" ON "encounters" ("treatment_plan_id");

-- Data step: a visit whose live procedures all belong to ONE plan is a session of it (visits with two plans stay NULL; appointments and
-- past categories are untouched - nothing is re-priced, owner decision #11).
UPDATE "encounters" e
SET "treatment_plan_id" = p."plan_id"
FROM (
  SELECT "encounter_id", MIN("treatment_plan_id"::text)::uuid AS "plan_id"
  FROM "procedures"
  WHERE "treatment_plan_id" IS NOT NULL AND "status" <> 'cancelled'
  GROUP BY "encounter_id"
  HAVING COUNT(DISTINCT "treatment_plan_id") = 1
) p
WHERE e."id" = p."encounter_id" AND e."treatment_plan_id" IS NULL;
