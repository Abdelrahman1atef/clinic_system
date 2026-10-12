-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('dental_clinic', 'clinic', 'medical_center', 'hospital', 'group');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('platform_owner', 'platform_support', 'platform_finance', 'platform_viewer');

-- CreateEnum
CREATE TYPE "PlatformAdminStatus" AS ENUM ('invited', 'pending_factor', 'active', 'deactivated');

-- CreateEnum
CREATE TYPE "ChannelStatus" AS ENUM ('not_connected', 'connected', 'error', 'disabled', 'platform_default');

-- CreateEnum
CREATE TYPE "ChannelConnection" AS ENUM ('embedded_signup', 'manual');

-- CreateEnum
CREATE TYPE "PlatformAuditOutcome" AS ENUM ('success', 'refused', 'failed');

-- DropForeignKey
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_user_id_fkey";

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "impersonator_id" UUID,
ALTER COLUMN "user_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "country" VARCHAR(2) NOT NULL DEFAULT 'SA',
ADD COLUMN     "slug" VARCHAR(40),
ADD COLUMN     "status_changed_at" TIMESTAMP(3),
ADD COLUMN     "type" "OrganizationType" NOT NULL DEFAULT 'dental_clinic';

-- CreateTable
CREATE TABLE "organization_status_changes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "from_status" "OrganizationStatus",
    "to_status" "OrganizationStatus" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "platform_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_admins" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "password_hash" TEXT,
    "role" "PlatformRole" NOT NULL,
    "status" "PlatformAdminStatus" NOT NULL DEFAULT 'invited',
    "totp_secret" JSONB,
    "totp_last_step" BIGINT,
    "recovery_codes" JSONB NOT NULL DEFAULT '[]',
    "factor_enrolled_at" TIMESTAMP(3),
    "last_login_at" TIMESTAMP(3),
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);

-- A platform administrator is unique by case-insensitive e-mail.
CREATE UNIQUE INDEX "platform_admins_email_lower_key" ON "platform_admins" (lower("email"));

-- CreateTable
CREATE TABLE "platform_audit_logs" (
    "id" UUID NOT NULL,
    "platform_admin_id" UUID,
    "role" "PlatformRole",
    "action" VARCHAR(80) NOT NULL,
    "target_type" VARCHAR(40),
    "target_id" VARCHAR(80),
    "organization_id" UUID,
    "reason" VARCHAR(500),
    "outcome" "PlatformAuditOutcome" NOT NULL,
    "changes" JSONB,
    "ip_address" VARCHAR(45),
    "user_agent" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_channel_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "connection" "ChannelConnection",
    "status" "ChannelStatus" NOT NULL DEFAULT 'not_connected',
    "sender" VARCHAR(120),
    "reply_to" VARCHAR(255),
    "whatsapp_business_account_id" VARCHAR(40),
    "whatsapp_phone_number_id" VARCHAR(40),
    "endpoint_token" VARCHAR(64),
    "credentials" JSONB,
    "credentials_hint" VARCHAR(12),
    "verified_at" TIMESTAMP(3),
    "last_error_at" TIMESTAMP(3),
    "last_error" VARCHAR(300),
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_channel_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_usage_daily" (
    "organization_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "users" INTEGER NOT NULL DEFAULT 0,
    "active_users" INTEGER NOT NULL DEFAULT 0,
    "providers" INTEGER NOT NULL DEFAULT 0,
    "branches" INTEGER NOT NULL DEFAULT 0,
    "patients" INTEGER NOT NULL DEFAULT 0,
    "appointments" INTEGER NOT NULL DEFAULT 0,
    "messages_whatsapp" INTEGER NOT NULL DEFAULT 0,
    "messages_sms" INTEGER NOT NULL DEFAULT 0,
    "messages_email" INTEGER NOT NULL DEFAULT 0,
    "documents" INTEGER NOT NULL DEFAULT 0,
    "storage_bytes" BIGINT NOT NULL DEFAULT 0,
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_usage_daily_pkey" PRIMARY KEY ("organization_id","date")
);

-- CreateIndex
CREATE INDEX "organization_status_changes_organization_id_created_at_idx" ON "organization_status_changes"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_audit_logs_organization_id_created_at_idx" ON "platform_audit_logs"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_audit_logs_platform_admin_id_created_at_idx" ON "platform_audit_logs"("platform_admin_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_audit_logs_action_created_at_idx" ON "platform_audit_logs"("action", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_channel_settings_whatsapp_phone_number_id_key" ON "tenant_channel_settings"("whatsapp_phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_channel_settings_endpoint_token_key" ON "tenant_channel_settings"("endpoint_token");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_channel_settings_organization_id_channel_key" ON "tenant_channel_settings"("organization_id", "channel");

-- CreateIndex
CREATE INDEX "audit_logs_impersonator_id_idx" ON "audit_logs"("impersonator_id");

-- CreateIndex
CREATE INDEX "organizations_status_idx" ON "organizations"("status");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_impersonator_id_fkey" FOREIGN KEY ("impersonator_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_status_changes" ADD CONSTRAINT "organization_status_changes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_status_changes" ADD CONSTRAINT "organization_status_changes_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_channel_settings" ADD CONSTRAINT "tenant_channel_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_usage_daily" ADD CONSTRAINT "tenant_usage_daily_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Data step (idempotent on a fresh or populated database) -------------------------------------------------

-- Slug from the English name: lower-case, runs of non-alphanumerics -> "-", trimmed, 3-40 characters, then -2, -3 ... on a clash.
WITH base AS (
  SELECT id,
         COALESCE(
           NULLIF(
             trim(both '-' from left(
               trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')),
               36
             )),
             ''
           ),
           'clinic'
         ) AS stem,
         created_at
  FROM "organizations"
  WHERE "slug" IS NULL
),
numbered AS (
  SELECT id, stem,
         row_number() OVER (PARTITION BY stem ORDER BY created_at, id) AS n
  FROM base
)
UPDATE "organizations" o
SET "slug" = CASE
      WHEN n.n = 1 AND length(n.stem) >= 3 THEN trim(both '-' from n.stem)
      WHEN length(n.stem) < 3 THEN left(n.stem || '-clinic', 30) || '-' || n.n
      ELSE n.stem || '-' || n.n
    END
FROM numbered n
WHERE o.id = n.id;

ALTER TABLE "organizations" ALTER COLUMN "slug" SET NOT NULL;
ALTER TABLE "organizations" ALTER COLUMN "slug" SET DEFAULT ('org-'::text || substr(replace((gen_random_uuid())::text, '-'::text, ''::text), 1, 12));
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_slug_format_check"
  CHECK ("slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$');

-- Country from the main branch (default SA).
UPDATE "organizations" o
SET "country" = upper(left(b."country", 2))
FROM "branches" b
WHERE b."organization_id" = o.id AND b."is_main" = true AND length(b."country") >= 2;

-- One lifecycle history row per existing organisation (written by the migration, so no administrator).
INSERT INTO "organization_status_changes" ("id", "organization_id", "from_status", "to_status", "reason", "created_at")
SELECT gen_random_uuid(), o.id, NULL, o."status", 'Recorded by the platform core migration', CURRENT_TIMESTAMP
FROM "organizations" o;

-- One channel setting per organisation and channel; the boot step promotes the env-configured ones to platform_default.
INSERT INTO "tenant_channel_settings" ("id", "organization_id", "channel", "provider", "status", "updated_at")
SELECT gen_random_uuid(), o.id, c.channel,
       CASE c.channel WHEN 'whatsapp' THEN 'meta' WHEN 'sms' THEN 'http' ELSE 'smtp' END,
       'not_connected', CURRENT_TIMESTAMP
FROM "organizations" o
CROSS JOIN (VALUES ('whatsapp'::"MessageChannel"), ('sms'::"MessageChannel"), ('email'::"MessageChannel")) AS c(channel);

-- ---- Hand-written constraints ---------------------------------------------------------------------------------

-- An audit entry has a clinic user, a platform administrator acting as support, or both.
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_check"
  CHECK ("user_id" IS NOT NULL OR "impersonator_id" IS NOT NULL);

-- Spec §17 rule 8: platform audit logs are immutable, like audit_logs.
CREATE OR REPLACE FUNCTION platform_audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'platform audit logs are immutable' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER platform_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON "platform_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION platform_audit_logs_immutable();
