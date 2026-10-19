-- 031 (MVP v1.26 §26 G20–G23): self-service sign-up and onboarding timestamps on organisations; pending sign-ups and
-- anonymous site events (platform-level tables — no organisation, no row-level policy). Additive only.

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "first_appointment_at" TIMESTAMP(3),
ADD COLUMN     "onboarding_hidden_at" TIMESTAMP(3),
ADD COLUMN     "signup_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "pending_signups" (
    "id" UUID NOT NULL,
    "email_normalized" VARCHAR(255) NOT NULL,
    "clinic_name" VARCHAR(150) NOT NULL,
    "clinic_name_ar" VARCHAR(150),
    "owner_first_name" VARCHAR(100) NOT NULL,
    "owner_last_name" VARCHAR(100) NOT NULL,
    "phone_e164" VARCHAR(20) NOT NULL,
    "country" VARCHAR(2) NOT NULL,
    "city" VARCHAR(100) NOT NULL,
    "specialty_id" UUID NOT NULL,
    "password_hash" VARCHAR(100) NOT NULL,
    "terms_version" VARCHAR(40) NOT NULL,
    "language" VARCHAR(2) NOT NULL,
    "attribution" JSONB NOT NULL DEFAULT '{}',
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_signups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_events" (
    "id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "props" JSONB NOT NULL DEFAULT '{}',
    "session_id" VARCHAR(36) NOT NULL,
    "language" VARCHAR(2) NOT NULL,
    "path" VARCHAR(200) NOT NULL,
    "occurred_on" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pending_signups_email_normalized_key" ON "pending_signups"("email_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "pending_signups_token_hash_key" ON "pending_signups"("token_hash");

-- CreateIndex
CREATE INDEX "pending_signups_expires_at_idx" ON "pending_signups"("expires_at");

-- CreateIndex
CREATE INDEX "site_events_occurred_on_name_idx" ON "site_events"("occurred_on", "name");

-- CreateIndex
CREATE INDEX "site_events_created_at_idx" ON "site_events"("created_at");

-- AddForeignKey
ALTER TABLE "pending_signups" ADD CONSTRAINT "pending_signups_specialty_id_fkey" FOREIGN KEY ("specialty_id") REFERENCES "specialties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

