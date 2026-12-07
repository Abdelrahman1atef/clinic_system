ALTER TABLE "audit_logs" ADD COLUMN "system_actor" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_actor_check";
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_check"
  CHECK ("user_id" IS NOT NULL OR "impersonator_id" IS NOT NULL OR ("system_actor" AND "entity_type" = 'accounting_journal'));
