-- 079 WP-14 T092-03 (NOTIFY-04): what one person has asked to be told, per notification type and surface.
--
-- Additive, and the default is the behaviour that exists today: a user with no rows receives everything. A row is written only to silence a type,
-- and a type in `NON_SWITCHABLE_TYPES` cannot have one at all - the service refuses it and says why (owner decision, 2026-12-26).
--
-- The channel column carries one value today (`in_app`). It is a column rather than a constant so a second surface is a value and a row, not a
-- migration of the table that already holds people's choices.
CREATE TYPE "NotificationChannel" AS ENUM ('in_app');

CREATE TABLE "notification_preferences" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "type" "NotificationType" NOT NULL,
  "channel" "NotificationChannel" NOT NULL DEFAULT 'in_app',
  "enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- One row per person, type and surface: a second row for the same triple would make "what did they choose" a question with two answers.
CREATE UNIQUE INDEX "notification_preferences_user_type_channel_key" ON "notification_preferences"("organization_id", "user_id", "type", "channel");
CREATE INDEX "notification_preferences_organization_id_user_id_idx" ON "notification_preferences"("organization_id", "user_id");

ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "notification_preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_preferences" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification_preferences" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "notification_preferences" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- Single-column keys into tenant tables, so the parent-tenant guard is what keeps a preference from naming another clinic's user.
SELECT public.ensure_parent_tenant_guards();
