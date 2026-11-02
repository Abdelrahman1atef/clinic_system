-- Audit CLN-13 (finish plan D9, MVP v1.61.1 section 8 rule 16): an appointment is not closed without a record. Staff cannot complete an appointment that has
-- no visit; an Owner or Admin may, with a reason - kept here with who did it, and listed in *Visits to invoice*. Additive: two nullable columns.
-- Rollback: prisma/rollback/20261103100000_complete_without_visit.sql

ALTER TABLE "appointments" ADD COLUMN "completed_without_visit_reason" TEXT;
ALTER TABLE "appointments" ADD COLUMN "completed_without_visit_by" UUID;
CREATE INDEX "appointments_completed_without_visit_idx" ON "appointments" ("organization_id", "date") WHERE "completed_without_visit_reason" IS NOT NULL;
