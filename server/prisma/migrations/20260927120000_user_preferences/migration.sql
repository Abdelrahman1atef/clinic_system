-- 014 workflow shortcuts (MVP v1.6 §6 rule 9): per-user interface preferences.
-- Data-preserving: existing users get {} (no preferences -> every screen uses its normal default).
ALTER TABLE "users" ADD COLUMN "preferences" JSONB NOT NULL DEFAULT '{}';
