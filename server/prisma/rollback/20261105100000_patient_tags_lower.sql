-- Rollback of 20261105100000_patient_tags_lower: the list's tag filter goes back to the exact (case-sensitive) match once the previous release runs.
-- Safe at any time: nothing else reads `tags_lower`.
DROP TRIGGER IF EXISTS patients_tags_lower_fill ON "patients";
DROP FUNCTION IF EXISTS patients_tags_lower_fill();
DROP INDEX IF EXISTS "patients_tags_lower_idx";
ALTER TABLE "patients" DROP COLUMN IF EXISTS "tags_lower";
