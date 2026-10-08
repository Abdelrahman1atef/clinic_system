-- 023 communication center (MVP v1.18 §13 *Communication Amendment*, §14 MarketingConsent, §19 indexes).

-- CreateEnum
CREATE TYPE "MessageTemplateType" AS ENUM ('appointment_reminder', 'appointment_confirmation', 'follow_up', 'payment_reminder', 'general', 'report');

-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('whatsapp', 'sms', 'email');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped');

-- CreateEnum
CREATE TYPE "MessageTrigger" AS ENUM ('appointment_confirmation', 'appointment_reminder_24h', 'appointment_reminder_2h', 'invoice_issued', 'invoice_overdue', 'follow_up_due');

-- CreateEnum
CREATE TYPE "MessageRelatedType" AS ENUM ('appointment', 'invoice', 'encounter');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('appointment', 'payment', 'system', 'alert');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "message_window_end" VARCHAR(5) NOT NULL DEFAULT '21:00',
ADD COLUMN     "message_window_start" VARCHAR(5) NOT NULL DEFAULT '08:00';

-- CreateTable
CREATE TABLE "message_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "MessageTemplateType" NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "language" VARCHAR(2) NOT NULL DEFAULT 'ar',
    "subject" VARCHAR(200),
    "body" TEXT NOT NULL,
    "variables" TEXT[],
    "whatsapp_template_name" VARCHAR(120),
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "seed_key" VARCHAR(80),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "template_id" UUID,
    "template_type" "MessageTemplateType" NOT NULL,
    "sent_by" UUID,
    "trigger" "MessageTrigger",
    "channel" "MessageChannel" NOT NULL,
    "recipient" VARCHAR(255) NOT NULL,
    "subject" VARCHAR(200),
    "body" TEXT NOT NULL,
    "status" "MessageStatus" NOT NULL DEFAULT 'queued',
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "provider_message_id" VARCHAR(128),
    "sent_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "error_message" TEXT,
    "related_entity_type" "MessageRelatedType",
    "related_entity_id" UUID,
    "dedup_key" VARCHAR(160),
    "resend_of_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title_key" VARCHAR(120) NOT NULL,
    "body_key" VARCHAR(120) NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "action_url" VARCHAR(255),
    "event_key" VARCHAR(160),
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_automations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "trigger" "MessageTrigger" NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "channels" "MessageChannel"[],
    "offset_minutes" INTEGER NOT NULL DEFAULT 0,
    "enabled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_automations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_consents" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT true,
    "sms_opt_in" BOOLEAN NOT NULL DEFAULT true,
    "email_opt_in" BOOLEAN NOT NULL DEFAULT true,
    "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "consent_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "message_templates_organization_id_is_active_idx" ON "message_templates"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "messages_patient_id_created_at_idx" ON "messages"("patient_id", "created_at");

-- CreateIndex
CREATE INDEX "messages_branch_id_created_at_idx" ON "messages"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "messages_status_created_at_idx" ON "messages"("status", "created_at");

-- CreateIndex
CREATE INDEX "messages_provider_message_id_idx" ON "messages"("provider_message_id");

-- CreateIndex
CREATE INDEX "messages_related_entity_type_related_entity_id_idx" ON "messages"("related_entity_type", "related_entity_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_is_read_created_at_idx" ON "notifications"("user_id", "is_read", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "message_automations_organization_id_trigger_key" ON "message_automations"("organization_id", "trigger");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_consents_patient_id_key" ON "marketing_consents"("patient_id");

-- AddForeignKey
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sent_by_fkey" FOREIGN KEY ("sent_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_resend_of_id_fkey" FOREIGN KEY ("resend_of_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_automations" ADD CONSTRAINT "message_automations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_consents" ADD CONSTRAINT "marketing_consents_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_consents" ADD CONSTRAINT "marketing_consents_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written partial unique indexes (023 research R8/R16; Prisma cannot express a WHERE clause).
-- §13 rule 10: at most one default template per organisation, type, channel and language.
CREATE UNIQUE INDEX "message_templates_default_key" ON "message_templates"("organization_id", "type", "channel", "language") WHERE "is_default";

-- Research R9: seeding is insert-only by key — a seeded template is never inserted twice.
CREATE UNIQUE INDEX "message_templates_seed_key_key" ON "message_templates"("organization_id", "seed_key") WHERE "seed_key" IS NOT NULL;

-- §13 rule 16: two scheduler runs create one automatic message (a duplicate insert fails with P2002 = already done).
CREATE UNIQUE INDEX "messages_dedup_key_key" ON "messages"("dedup_key") WHERE "dedup_key" IS NOT NULL;

-- §13 rule 23: the daily summary reaches each user once.
CREATE UNIQUE INDEX "notifications_user_event_key" ON "notifications"("user_id", "event_key") WHERE "event_key" IS NOT NULL;

-- Hand-written CHECK constraints (Prisma does not model them).
-- §13 rule 16: the send window is two HH:mm times, start before end (zero-padded, so a byte comparison orders them).
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_message_window_check" CHECK (
  "message_window_start" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND "message_window_end" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND "message_window_start" COLLATE "C" < "message_window_end" COLLATE "C"
);

-- §13 rule 3 (v1.18 field change): a template is Arabic or English.
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_language_check" CHECK ("language" IN ('ar', 'en'));

-- §13 rule 18: provider calls made.
ALTER TABLE "messages" ADD CONSTRAINT "messages_attempts_check" CHECK ("attempts" >= 0);

-- §13 rule 14: the delay is never negative; the channel order lists one to three channels (distinct — the validator).
ALTER TABLE "message_automations" ADD CONSTRAINT "message_automations_offset_minutes_check" CHECK ("offset_minutes" >= 0);
ALTER TABLE "message_automations" ADD CONSTRAINT "message_automations_channels_check" CHECK ("channels" IS NOT NULL AND cardinality("channels") BETWEEN 1 AND 3);

-- DATA STEP (023 research R16): the new permission pair `message_templates:write` and its default grants (Owner and
-- Admin, scope all — MVP v1.18 §20) for every existing organisation. Runs once per database; the pair is new, so no
-- administrator can have changed it before. ON CONFLICT DO NOTHING keeps the step idempotent and never touches an
-- existing grant. Custom roles receive nothing.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'message_templates', 'write')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner', 'message_templates', 'write', 'all'),
    ('admin', 'message_templates', 'write', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
