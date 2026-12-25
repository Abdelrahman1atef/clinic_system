-- An audit entry names a clinic user or a platform administrator acting as support - except where a command run on the clinic's own machine did the
-- work, and there is no person to name.
--
-- 20261204132000 wrote that exception for one feature and narrowed the rule to it (`entity_type = 'accounting_journal'`), so every other offline
-- command's row was refused by the database: `bootstrap --set-password` and `bootstrap --set-specialty` both record as the system, and both were
-- losing the entry with nothing watching. An audit trail that silently omits the two actions a locked-out clinic takes on its own machine is worse
-- than one with a null actor.
--
-- The allowlist is explicit - the entity types an offline command legitimately writes - rather than "system_actor is always fine": a system row
-- about a patient, an invoice or an appointment would still be a record that cannot say who acted, and that stays refused.
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_actor_check";
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_check"
  CHECK (
    "user_id" IS NOT NULL
    OR "impersonator_id" IS NOT NULL
    OR ("system_actor" AND "entity_type" IN ('accounting_journal', 'organization', 'user'))
  );
