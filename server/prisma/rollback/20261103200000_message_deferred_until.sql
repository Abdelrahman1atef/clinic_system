-- Rolls back 20261103200000_message_deferred_until: drops the column. The previous release never reads it; run this only to put the schema back as it was
-- (then delete the migration's row from _prisma_migrations if it must run again).
ALTER TABLE "messages" DROP COLUMN IF EXISTS "deferred_until";
