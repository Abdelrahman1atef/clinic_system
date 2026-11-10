-- Audit C6-11: the clinic's own SMS setting carries the promotional sender ID it registered with its provider (campaign messages only). Additive, nullable.
-- Rollback: prisma/rollback/20261110100000_channel_marketing_sender.sql (safe at any time; campaigns then go out under the normal sender).
ALTER TABLE "tenant_channel_settings" ADD COLUMN "marketing_sender" VARCHAR(120);
