-- #538: a visit with nothing recorded is still closable - with a stated reason.
--
-- The completion path already bills the consultation by visit category, already moves the patient's `last_visit_date` and already
-- counts as a visit; what changes is the guard that refused the close. These three columns keep the reason, the person and the
-- moment, the way `reopen_reason` / `reopened_by` / `reopened_at` keep a reopen.
--
-- Additive, NO data step: a visit closed before this migration has no marker, which reads as "the doctor recorded something".
-- Rollback: prisma/rollback/20261223160000_encounter_closed_empty.sql.
ALTER TABLE "encounters" ADD COLUMN "closed_empty_reason" TEXT;
ALTER TABLE "encounters" ADD COLUMN "closed_empty_by" UUID;
ALTER TABLE "encounters" ADD COLUMN "closed_empty_at" TIMESTAMP(3);
