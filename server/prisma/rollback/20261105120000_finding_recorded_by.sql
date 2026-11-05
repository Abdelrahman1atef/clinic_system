-- Rollback of 20261105120000_finding_recorded_by (audit C4-18). Safe at any time: the author columns are additive; the audit log keeps naming the recorder.
-- C1-08: the parent-tenant guards on the two columns go first (never CASCADE).
DO $guards$ BEGIN IF to_regprocedure('public.drop_parent_tenant_guards(text,text)') IS NOT NULL THEN PERFORM public.drop_parent_tenant_guards('diagnoses', 'recorded_by'); PERFORM public.drop_parent_tenant_guards('tooth_conditions', 'recorded_by'); END IF; END $guards$;
ALTER TABLE "tooth_conditions" DROP COLUMN IF EXISTS "recorded_by";
ALTER TABLE "diagnoses" DROP COLUMN IF EXISTS "recorded_by";
