-- Audit C4-18 (MVP v1.61.3 section 9): who recorded a finding or a tooth condition is a column of its own, not only a line of the audit log - assistants record
-- symptoms and signs, so the visit's provider is no stand-in. Rows written before this carry no author (NULL: the audit log still names them).
ALTER TABLE "diagnoses" ADD COLUMN "recorded_by" UUID;
ALTER TABLE "tooth_conditions" ADD COLUMN "recorded_by" UUID;

ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tooth_conditions" ADD CONSTRAINT "tooth_conditions_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "diagnoses_recorded_by_idx" ON "diagnoses"("recorded_by");
CREATE INDEX "tooth_conditions_recorded_by_idx" ON "tooth_conditions"("recorded_by");

-- The parent-tenant guard (audit C1-08) covers every single-column foreign key between two clinic tables; where it exists, these two get theirs now.
DO $$ BEGIN IF to_regprocedure('public.ensure_parent_tenant_guards()') IS NOT NULL THEN PERFORM public.ensure_parent_tenant_guards(); END IF; END $$;
