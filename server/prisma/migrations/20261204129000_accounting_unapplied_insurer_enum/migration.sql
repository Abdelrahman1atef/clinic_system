-- rollback-safe: Add-only enum value is unused by existing rows and the previous API does not write it; deploy the writer only after this migration.
ALTER TYPE "AccountingAccountSourceKey" ADD VALUE IF NOT EXISTS 'unapplied_insurer';
