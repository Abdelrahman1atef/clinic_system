-- E1 (audit MSG-03): the send worker puts an automatic or campaign message off to the next opening of its send window; the message's expiry counts from the later
-- of that moment and its creation. Additive: one nullable column (every existing message has none).
-- rollback-safe: additive nullable column; the previous release ignores it. Rollback: prisma/rollback/20261103200000_message_deferred_until.sql

ALTER TABLE "messages" ADD COLUMN "deferred_until" TIMESTAMP(3);
