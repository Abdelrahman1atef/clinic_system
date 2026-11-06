-- MVP v1.56 rollback of 20261031100100_treatment_sessions (docs/operations/release-rollback.md). Run as the database owner with psql
-- (`psql -v ON_ERROR_STOP=1 -1 -f ...`). Drops the session columns, constraints and indexes; the two enum values added by
-- 20261031100000_treatment_sessions_enum stay (an enum value cannot be dropped) and are simply unused. Past visit categories are untouched.
DROP INDEX IF EXISTS "encounters_treatment_plan_id_idx";
DROP INDEX IF EXISTS "appointments_treatment_plan_id_idx";
ALTER TABLE "encounters" DROP CONSTRAINT IF EXISTS "encounters_treatment_plan_id_fkey";
ALTER TABLE "appointments" DROP CONSTRAINT IF EXISTS "appointments_treatment_plan_id_fkey";
-- C1-08: a foreign-key column carries its parent-tenant guard (a trigger that depends on the column), which goes before the column does.
-- (one line: the migration tests split a rollback file into statements at a semicolon that ends a line)
DO $guards$ BEGIN IF to_regprocedure('public.drop_parent_tenant_guards(text,text)') IS NOT NULL THEN PERFORM public.drop_parent_tenant_guards('encounters', 'treatment_plan_id'); PERFORM public.drop_parent_tenant_guards('appointments', 'treatment_plan_id'); PERFORM public.drop_parent_tenant_guards('treatment_plans', 'session_count_changed_by'); END IF; END $guards$;
ALTER TABLE "encounters" DROP COLUMN IF EXISTS "treatment_plan_id";
ALTER TABLE "appointments" DROP COLUMN IF EXISTS "treatment_plan_id";
ALTER TABLE "treatment_plans" DROP CONSTRAINT IF EXISTS "treatment_plans_expected_session_count_check";
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "session_count_changed_by";
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "session_count_changed_at";
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "session_count_reason";
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "expected_session_count";
