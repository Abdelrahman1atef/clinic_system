-- Rollback of 20261110100000_channel_marketing_sender (audit C6-11). Safe at any time: campaigns go out under the normal sender again.
ALTER TABLE "tenant_channel_settings" DROP COLUMN IF EXISTS "marketing_sender";
