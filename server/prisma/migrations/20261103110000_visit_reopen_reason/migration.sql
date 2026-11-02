-- Audit T2-4 (finish plan D21, MVP v1.61.1 section 9 rule 9): reopening a completed visit needs a reason, kept with the visit and shown in the timeline.
-- Additive: one nullable column (visits reopened before this have none). Rollback: prisma/rollback/20261103110000_visit_reopen_reason.sql

ALTER TABLE "encounters" ADD COLUMN "reopen_reason" TEXT;
