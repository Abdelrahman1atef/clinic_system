-- 024 (MVP v1.19 §14 *Segmentation Amendment*, §13, §18, §19): saved segments, campaigns and their recipients, the
-- campaign link on messages, the marketing consent method, the organisation's marketing window and the `marketing`
-- template type. No permission data step (segmentation:read / segmentation:write exist since 003).
--
-- `ALTER TYPE "MessageTemplateType" ADD VALUE 'marketing'` is not used by any other statement of this migration
-- (PostgreSQL refuses a new enum value inside the transaction that added it) — the templates are seeded at boot.

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('scheduled', 'sending', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "CampaignRecipientStatus" AS ENUM ('pending', 'released', 'excluded');

-- CreateEnum
CREATE TYPE "CampaignExclusion" AS ENUM ('no_marketing_consent', 'channel_opted_out', 'no_recipient', 'already_contacted_today', 'patient_inactive');

-- CreateEnum
CREATE TYPE "CampaignCancelReason" AS ENUM ('user', 'audience_too_large', 'no_eligible_recipients', 'channel_unavailable');

-- CreateEnum
CREATE TYPE "MarketingConsentMethod" AS ENUM ('in_person', 'phone', 'signed_form', 'patient_reply');

-- AlterEnum
ALTER TYPE "MessageTemplateType" ADD VALUE 'marketing';

-- AlterTable
ALTER TABLE "marketing_consents" ADD COLUMN     "marketing_changed_at" TIMESTAMP(3),
ADD COLUMN     "marketing_changed_by" UUID,
ADD COLUMN     "marketing_method" "MarketingConsentMethod";

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "campaign_id" UUID;

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "marketing_window_end" VARCHAR(5) NOT NULL DEFAULT '21:00',
ADD COLUMN     "marketing_window_start" VARCHAR(5) NOT NULL DEFAULT '09:00';

-- CreateTable
CREATE TABLE "saved_segments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "filters" JSONB NOT NULL,
    "patient_count" INTEGER NOT NULL DEFAULT 0,
    "counted_at" TIMESTAMP(3),
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "filters" JSONB NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "content" JSONB NOT NULL,
    "status" "CampaignStatus" NOT NULL DEFAULT 'scheduled',
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" UUID,
    "cancel_reason" "CampaignCancelReason",
    "matched_count" INTEGER NOT NULL DEFAULT 0,
    "eligible_count" INTEGER NOT NULL DEFAULT 0,
    "excluded_counts" JSONB NOT NULL DEFAULT '{}',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_recipients" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "status" "CampaignRecipientStatus" NOT NULL DEFAULT 'pending',
    "exclusion" "CampaignExclusion",
    "message_id" UUID,
    "released_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_segments_organization_id_deleted_at_created_at_idx" ON "saved_segments"("organization_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "campaigns_organization_id_status_scheduled_at_idx" ON "campaigns"("organization_id", "status", "scheduled_at");

-- CreateIndex
CREATE INDEX "campaigns_organization_id_created_at_idx" ON "campaigns"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "campaigns_segment_id_idx" ON "campaigns"("segment_id");

-- CreateIndex
CREATE INDEX "campaign_recipients_campaign_id_status_idx" ON "campaign_recipients"("campaign_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_recipients_campaign_id_patient_id_key" ON "campaign_recipients"("campaign_id", "patient_id");

-- CreateIndex
CREATE INDEX "messages_campaign_id_status_idx" ON "messages"("campaign_id", "status");

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_consents" ADD CONSTRAINT "marketing_consents_marketing_changed_by_fkey" FOREIGN KEY ("marketing_changed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_segments" ADD CONSTRAINT "saved_segments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_segments" ADD CONSTRAINT "saved_segments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_segments" ADD CONSTRAINT "saved_segments_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "saved_segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written partial unique indexes (024 research R5/R7; Prisma cannot express an expression or a WHERE clause).
-- §14 rule 9: a segment name is unique per organisation ignoring case among segments not deleted.
CREATE UNIQUE INDEX "saved_segments_organization_id_lower_name_key" ON "saved_segments"("organization_id", lower("name")) WHERE "deleted_at" IS NULL;

-- §14 rule 16: a message belongs to at most one recipient.
CREATE UNIQUE INDEX "campaign_recipients_message_id_key" ON "campaign_recipients"("message_id") WHERE "message_id" IS NOT NULL;

-- Hand-written CHECK constraints (Prisma does not model them).
-- §14 rules 16, 21: the marketing window is two HH:mm times, start before end (zero-padded, so a byte comparison orders them).
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_marketing_window_check" CHECK (
  "marketing_window_start" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND "marketing_window_end" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND "marketing_window_start" COLLATE "C" < "marketing_window_end" COLLATE "C"
);

-- §14 SavedSegment: the last count is never negative.
ALTER TABLE "saved_segments" ADD CONSTRAINT "saved_segments_patient_count_check" CHECK ("patient_count" >= 0);

-- §14 Campaign: the stored counts are never negative.
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_counts_check" CHECK ("matched_count" >= 0 AND "eligible_count" >= 0);

-- §14 rules 15–16: a recipient carries a reason exactly when it is excluded.
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_exclusion_check" CHECK (("status" = 'excluded') = ("exclusion" IS NOT NULL));
