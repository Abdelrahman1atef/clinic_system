-- rollback-safe: legacy_file_number was replaced by patients.previous_file_number in 026 and the previous
-- release's code no longer reads this column.
ALTER TABLE "Patient" DROP COLUMN "legacy_file_number";
