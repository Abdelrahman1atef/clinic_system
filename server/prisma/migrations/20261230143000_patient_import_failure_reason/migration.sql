-- 026 US5: why a run ended `failed`. One nullable column, no default and no backfill: a row that failed before this
-- migration keeps NULL and the client falls back to its generic message, which is the truth about it.
ALTER TABLE "patient_imports" ADD COLUMN "failure_reason" VARCHAR(64);
