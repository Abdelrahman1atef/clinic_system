-- MVP v1.54 rollback of 20261030200000_follow_up_policy (docs/operations/release-rollback.md). Run as the database owner with
-- psql (`psql -v ON_ERROR_STOP=1 -1 -f …`). Drops the arrival-fixed category, the policy snapshots and the confirmation stamp;
-- the visit category stays on each visit (encounters.visit_category), as before the feature.
DROP INDEX IF EXISTS "appointments_patient_provider_category_idx";
ALTER TABLE "organizations" DROP COLUMN IF EXISTS "follow_up_policy_confirmed_at";
ALTER TABLE "appointments" DROP COLUMN IF EXISTS "free_follow_ups_snapshot";
ALTER TABLE "appointments" DROP COLUMN IF EXISTS "follow_up_window_days_snapshot";
ALTER TABLE "appointments" DROP COLUMN IF EXISTS "visit_category";
