-- Rollback of 20261105120000_finding_recorded_by (audit C4-18). Safe at any time: the author columns are additive; the audit log keeps naming the recorder.
ALTER TABLE "tooth_conditions" DROP COLUMN IF EXISTS "recorded_by";
ALTER TABLE "diagnoses" DROP COLUMN IF EXISTS "recorded_by";
