-- Rollback of 20261103110000_visit_reopen_reason (audit T2-4, D21). Safe at any time: the reasons given are lost, nothing else depends on the column.
ALTER TABLE "encounters" DROP COLUMN IF EXISTS "reopen_reason";
