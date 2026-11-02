-- Rollback of 20261103100000_complete_without_visit (audit CLN-13, D9). Safe at any time: the reasons given are lost, nothing else depends on the columns.
DROP INDEX IF EXISTS "appointments_completed_without_visit_idx";
ALTER TABLE "appointments" DROP COLUMN IF EXISTS "completed_without_visit_by";
ALTER TABLE "appointments" DROP COLUMN IF EXISTS "completed_without_visit_reason";
