-- 051 (MVP v1.49 §5, §9 rules 26–27, §19; clinic feedback 2026-10-27, owner decisions 2026-10-28): the doctor's visit flow.
-- A service names the diagnosis it treats (`procedures.diagnosis_id`, optional — a finding of kind diagnosis of the same
-- patient, checked by the service) and a clinic may require it (`organizations.services_need_diagnosis`, off by default).
-- Additive: two columns, one foreign key, one index. No data step, no new table, permission or row-level-security policy
-- (both tables already have their forced policies). The previous release ignores both columns.
-- Diagnoses are soft-deleted, so ON DELETE SET NULL fires only during a tenant deletion, which removes procedures first.

ALTER TABLE "procedures" ADD COLUMN "diagnosis_id" UUID;

ALTER TABLE "procedures" ADD CONSTRAINT "procedures_diagnosis_id_fkey"
  FOREIGN KEY ("diagnosis_id") REFERENCES "diagnoses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- §19 (v1.49): the services linked to a diagnosis (the removal guard of §9 rule 26).
CREATE INDEX "procedures_diagnosis_id_idx" ON "procedures"("diagnosis_id");

ALTER TABLE "organizations" ADD COLUMN "services_need_diagnosis" BOOLEAN NOT NULL DEFAULT false;
