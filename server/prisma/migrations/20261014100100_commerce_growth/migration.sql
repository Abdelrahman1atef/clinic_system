-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "support_session_id" UUID;

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "held_at" TIMESTAMP(3),
ADD COLUMN     "hold_reason" "CampaignHoldReason";

-- AlterTable
ALTER TABLE "organization_status_changes" ADD COLUMN     "cause" "StatusCause" NOT NULL DEFAULT 'operator';

-- AlterTable
ALTER TABLE "organizations"
ADD COLUMN     "logo_bytes" INTEGER,
ADD COLUMN     "mfa_required_for_all" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "plan_id" UUID,
ADD COLUMN     "status_cause" "StatusCause" NOT NULL DEFAULT 'operator',
ADD COLUMN     "support_access" "SupportAccess" NOT NULL DEFAULT 'allowed_with_notice',
ADD COLUMN     "trial_ends_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "photo_bytes" INTEGER;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "avatar_bytes" INTEGER,
ADD COLUMN     "mfa_enrolled_at" TIMESTAMP(3),
ADD COLUMN     "recovery_codes" JSONB,
ADD COLUMN     "totp_last_step" BIGINT,
ADD COLUMN     "totp_secret" JSONB;

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "price_monthly" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "price_yearly" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'SAR',
    "limits" JSONB NOT NULL DEFAULT '{}',
    "module_keys" TEXT[],
    "is_public" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" "PlanStatus" NOT NULL DEFAULT 'active',
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_plan_changes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "from_plan_id" UUID,
    "to_plan_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "note" VARCHAR(500),
    "platform_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_plan_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_limit_overrides" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "limit_key" "LimitKey" NOT NULL,
    "value" BIGINT,
    "reason" VARCHAR(500) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "set_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_limit_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flags" (
    "id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "description" VARCHAR(300) NOT NULL DEFAULT '',
    "description_ar" VARCHAR(300) NOT NULL DEFAULT '',
    "default_enabled" BOOLEAN NOT NULL DEFAULT true,
    "starts_at" TIMESTAMP(3),
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_feature_overrides" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "set_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_feature_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "platform_admin_id" UUID NOT NULL,
    "target_user_id" UUID NOT NULL,
    "mode" "SupportSessionMode" NOT NULL,
    "ticket_reference" VARCHAR(60) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "minutes" SMALLINT NOT NULL,
    "status" "SupportSessionStatus" NOT NULL,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMP(3),
    "declined_by_user_id" UUID,
    "declined_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "ended_by" "SupportSessionEndReason",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_passkeys" (
    "id" UUID NOT NULL,
    "platform_admin_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "credential_id" TEXT NOT NULL,
    "public_key" BYTEA NOT NULL,
    "sign_count" BIGINT NOT NULL DEFAULT 0,
    "backup_eligible" BOOLEAN NOT NULL DEFAULT false,
    "backup_state" BOOLEAN NOT NULL DEFAULT false,
    "transports" TEXT[],
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_passkeys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_settings" (
    "key" VARCHAR(60) NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "title_ar" VARCHAR(160) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "body_ar" VARCHAR(2000) NOT NULL,
    "severity" "AnnouncementSeverity" NOT NULL DEFAULT 'info',
    "audience" JSONB NOT NULL,
    "roles" "AnnouncementRoles" NOT NULL DEFAULT 'everyone',
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "dismissible" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "ended_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement_dismissals" (
    "id" UUID NOT NULL,
    "announcement_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcement_dismissals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "body_regions" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "parent_id" UUID,
    "anchor_key" VARCHAR(60),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "body_regions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "specialties" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "parent_id" UUID,
    "body_region_ids" UUID[],
    "status" "SpecialtyStatus" NOT NULL DEFAULT 'requested',
    "module_keys" TEXT[],
    "summary" VARCHAR(500) NOT NULL DEFAULT '',
    "summary_ar" VARCHAR(500) NOT NULL DEFAULT '',
    "coverage" JSONB NOT NULL DEFAULT '[]',
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "notes" VARCHAR(1000),
    "fit_rating" SMALLINT,
    "market_rating" SMALLINT,
    "risk_rating" SMALLINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "specialties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "specialty_status_changes" (
    "id" UUID NOT NULL,
    "specialty_id" UUID NOT NULL,
    "from_status" "SpecialtyStatus",
    "to_status" "SpecialtyStatus" NOT NULL,
    "note" VARCHAR(500) NOT NULL,
    "platform_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "specialty_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_specialties" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "specialty_id" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_specialties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "source" "LeadSource" NOT NULL,
    "status" "LeadStatus" NOT NULL DEFAULT 'new',
    "lost_reason" VARCHAR(200),
    "name" VARCHAR(160),
    "clinic_name" VARCHAR(160),
    "role" VARCHAR(80),
    "city" VARCHAR(80),
    "email" VARCHAR(255),
    "email_normalized" VARCHAR(255),
    "phone" VARCHAR(40),
    "phone_e164" VARCHAR(20),
    "country" VARCHAR(2),
    "language" VARCHAR(2),
    "specialty_id" UUID,
    "requested_specialty_text" VARCHAR(200),
    "plan_interest" VARCHAR(40),
    "branches" SMALLINT,
    "staff_size" SMALLINT,
    "contact_consent_at" TIMESTAMP(3),
    "marketing_consent_at" TIMESTAMP(3),
    "progress_consent_at" TIMESTAMP(3),
    "contact_consent_withdrawn_at" TIMESTAMP(3),
    "marketing_consent_withdrawn_at" TIMESTAMP(3),
    "progress_consent_withdrawn_at" TIMESTAMP(3),
    "consent_text_version" VARCHAR(40),
    "lawful_basis" "LawfulBasis" NOT NULL,
    "contact_origin" VARCHAR(200),
    "entered_by" UUID,
    "utm" JSONB,
    "first_touch" JSONB,
    "assigned_to" UUID,
    "organization_id" UUID,
    "merged_into_id" UUID,
    "erased_at" TIMESTAMP(3),
    "review_flag" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_events" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "kind" "LeadEventKind" NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "platform_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "specialty_requests" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "specialty_id" UUID,
    "free_text" VARCHAR(200),
    "body_region_id" UUID,
    "design_partner_interest" BOOLEAN NOT NULL DEFAULT false,
    "notify_on_progress" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "specialty_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_requests" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "preferred_slot" VARCHAR(120),
    "channel" "DemoChannel" NOT NULL,
    "status" "DemoStatus" NOT NULL DEFAULT 'requested',
    "scheduled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organization_plan_changes_organization_id_created_at_idx" ON "organization_plan_changes"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_limit_overrides_organization_id_limit_key_key" ON "tenant_limit_overrides"("organization_id", "limit_key");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_key_key" ON "feature_flags"("key");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_feature_overrides_organization_id_key_key" ON "tenant_feature_overrides"("organization_id", "key");

-- CreateIndex
CREATE INDEX "support_sessions_organization_id_status_idx" ON "support_sessions"("organization_id", "status");

-- CreateIndex
CREATE INDEX "support_sessions_platform_admin_id_status_idx" ON "support_sessions"("platform_admin_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "platform_passkeys_credential_id_key" ON "platform_passkeys"("credential_id");

-- CreateIndex
CREATE INDEX "platform_passkeys_platform_admin_id_idx" ON "platform_passkeys"("platform_admin_id");

-- CreateIndex
CREATE INDEX "announcements_starts_at_ends_at_idx" ON "announcements"("starts_at", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_dismissals_announcement_id_user_id_key" ON "announcement_dismissals"("announcement_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "body_regions_slug_key" ON "body_regions"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "specialties_slug_key" ON "specialties"("slug");

-- CreateIndex
CREATE INDEX "specialties_status_idx" ON "specialties"("status");

-- CreateIndex
CREATE INDEX "specialty_status_changes_specialty_id_created_at_idx" ON "specialty_status_changes"("specialty_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "organization_specialties_organization_id_specialty_id_key" ON "organization_specialties"("organization_id", "specialty_id");

-- CreateIndex
CREATE INDEX "leads_status_assigned_to_idx" ON "leads"("status", "assigned_to");

-- CreateIndex
CREATE INDEX "leads_specialty_id_idx" ON "leads"("specialty_id");

-- CreateIndex
CREATE INDEX "lead_events_lead_id_created_at_idx" ON "lead_events"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "specialty_requests_specialty_id_created_at_idx" ON "specialty_requests"("specialty_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "specialty_requests_lead_id_specialty_id_key" ON "specialty_requests"("lead_id", "specialty_id");

-- CreateIndex
CREATE INDEX "demo_requests_lead_id_idx" ON "demo_requests"("lead_id");

-- CreateIndex
CREATE INDEX "organizations_plan_id_idx" ON "organizations"("plan_id");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_support_session_id_fkey" FOREIGN KEY ("support_session_id") REFERENCES "support_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_plan_changes" ADD CONSTRAINT "organization_plan_changes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_plan_changes" ADD CONSTRAINT "organization_plan_changes_from_plan_id_fkey" FOREIGN KEY ("from_plan_id") REFERENCES "plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_plan_changes" ADD CONSTRAINT "organization_plan_changes_to_plan_id_fkey" FOREIGN KEY ("to_plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_plan_changes" ADD CONSTRAINT "organization_plan_changes_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_limit_overrides" ADD CONSTRAINT "tenant_limit_overrides_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_feature_overrides" ADD CONSTRAINT "tenant_feature_overrides_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_passkeys" ADD CONSTRAINT "platform_passkeys_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "body_regions" ADD CONSTRAINT "body_regions_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "body_regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "specialties" ADD CONSTRAINT "specialties_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "specialties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "specialty_status_changes" ADD CONSTRAINT "specialty_status_changes_specialty_id_fkey" FOREIGN KEY ("specialty_id") REFERENCES "specialties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_specialties" ADD CONSTRAINT "organization_specialties_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_specialties" ADD CONSTRAINT "organization_specialties_specialty_id_fkey" FOREIGN KEY ("specialty_id") REFERENCES "specialties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_specialty_id_fkey" FOREIGN KEY ("specialty_id") REFERENCES "specialties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "specialty_requests" ADD CONSTRAINT "specialty_requests_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "specialty_requests" ADD CONSTRAINT "specialty_requests_specialty_id_fkey" FOREIGN KEY ("specialty_id") REFERENCES "specialties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_requests" ADD CONSTRAINT "demo_requests_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Hand-written constraints and indexes (not expressible in the Prisma schema) ---------------------------------------
CREATE UNIQUE INDEX "plans_code_lower_key" ON "plans" (lower("code"));
CREATE UNIQUE INDEX "organization_specialties_primary_key" ON "organization_specialties" ("organization_id") WHERE "is_primary";
CREATE INDEX "organizations_trial_ends_at_idx" ON "organizations" ("trial_ends_at") WHERE "status" = 'trialing';
CREATE INDEX "audit_logs_support_session_id_idx" ON "audit_logs" ("support_session_id") WHERE "support_session_id" IS NOT NULL;
CREATE INDEX "leads_email_normalized_idx" ON "leads" ("email_normalized") WHERE "erased_at" IS NULL AND "merged_into_id" IS NULL;
CREATE INDEX "leads_phone_e164_idx" ON "leads" ("phone_e164") WHERE "erased_at" IS NULL AND "merged_into_id" IS NULL;
CREATE INDEX "leads_unconverted_activity_idx" ON "leads" ("last_activity_at") WHERE "organization_id" IS NULL AND "erased_at" IS NULL;
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_minutes_check" CHECK ("minutes" BETWEEN 1 AND 60);
ALTER TABLE "specialties" ADD CONSTRAINT "specialties_ratings_check" CHECK (
  ("fit_rating" IS NULL OR "fit_rating" BETWEEN 0 AND 5) AND ("market_rating" IS NULL OR "market_rating" BETWEEN 0 AND 5)
  AND ("risk_rating" IS NULL OR "risk_rating" BETWEEN 0 AND 5));
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_check" CHECK ("erased_at" IS NOT NULL OR "email" IS NOT NULL OR "phone" IS NOT NULL OR "merged_into_id" IS NOT NULL);
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_window_check" CHECK ("ends_at" > "starts_at");

-- ---- DATA STEP 1: plans, and every existing organisation gets Enterprise (MVP §25 P34) --------------------------------
-- Enterprise has a fixed id: it is the default plan of an organisation created without a choice (the legacy
-- behaviour: every module, no limits). The operator console always sends an explicit plan (feature 028 T060).
INSERT INTO "plans" ("id", "code", "name", "name_ar", "price_monthly", "price_yearly", "limits", "module_keys", "is_public", "sort_order")
VALUES
  (gen_random_uuid(), 'starter', 'Starter', 'المبتدئ', 249, 2988,
   '{"users":3,"providers":2,"branches":1,"messages_per_month":500,"storage_bytes":2147483648}',
   ARRAY['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.communication.manual','core.communication.automations.basic','core.reports','dental.chart'],
   false, 10),
  (gen_random_uuid(), 'clinic', 'Clinic', 'العيادة', 549, 6588,
   '{"users":10,"providers":5,"branches":1,"messages_per_month":3000,"storage_bytes":10737418240}',
   ARRAY['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','clinical.exchange'],
   false, 20),
  (gen_random_uuid(), 'multi_branch', 'Multi-branch', 'متعدد الفروع', 1199, 14388,
   '{"users":40,"providers":20,"branches":5,"messages_per_month":15000,"storage_bytes":53687091200}',
   ARRAY['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','dental.perio.research','clinical.exchange','org.multibranch'],
   false, 30),
  ('00000000-0000-4000-8000-0000000000e1', 'enterprise', 'Enterprise', 'المؤسسات', 0, 0,
   '{"users":null,"providers":null,"branches":null,"messages_per_month":null,"storage_bytes":null}',
   ARRAY['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','dental.perio.research','clinical.exchange','org.multibranch'],
   false, 40);

UPDATE "organizations" SET "plan_id" = (SELECT "id" FROM "plans" WHERE "code" = 'enterprise');

-- the 027 label had no behaviour: keep it as the note of each organisation's first plan-history row
INSERT INTO "organization_plan_changes" ("id", "organization_id", "from_plan_id", "to_plan_id", "reason", "note", "platform_admin_id", "created_at")
SELECT gen_random_uuid(), o."id", NULL, o."plan_id", 'Existing organisations receive Enterprise (028 migration)',
       left(o."subscription_plan", 500), NULL, now()
FROM "organizations" o;

ALTER TABLE "organizations" ALTER COLUMN "plan_id" SET NOT NULL;
ALTER TABLE "organizations" ALTER COLUMN "plan_id" SET DEFAULT '00000000-0000-4000-8000-0000000000e1';
-- rollback-safe: the label was never read after 027 and is preserved in organization_plan_changes.note
ALTER TABLE "organizations" DROP COLUMN "subscription_plan";

-- ---- DATA STEP 2: starter body regions and Dentistry as the primary specialty of every organisation -------------------
INSERT INTO "body_regions" ("id", "slug", "name", "name_ar", "parent_id", "sort_order")
VALUES
  (gen_random_uuid(), 'head-and-neck', 'Head and neck', 'الرأس والرقبة', NULL, 10);
INSERT INTO "body_regions" ("id", "slug", "name", "name_ar", "parent_id", "sort_order")
SELECT gen_random_uuid(), 'mouth', 'Mouth', 'الفم', "id", 10 FROM "body_regions" WHERE "slug" = 'head-and-neck';
INSERT INTO "body_regions" ("id", "slug", "name", "name_ar", "parent_id", "sort_order")
SELECT gen_random_uuid(), 'teeth', 'Teeth', 'الأسنان', "id", 10 FROM "body_regions" WHERE "slug" = 'mouth';

INSERT INTO "specialties" ("id", "slug", "name", "name_ar", "body_region_ids", "status", "module_keys", "summary", "summary_ar", "coverage", "is_featured", "sort_order")
SELECT gen_random_uuid(), 'dentistry', 'Dentistry', 'طب الأسنان', ARRAY["id"], 'available',
       ARRAY['dental.chart','dental.perio'],
       'Charting, treatment plans, periodontal exams and billing for dental clinics.',
       'مخطط الأسنان وخطط العلاج وفحوصات اللثة والفوترة لعيادات الأسنان.',
       '[]'::jsonb, true, 10
FROM "body_regions" WHERE "slug" = 'teeth';

INSERT INTO "specialty_status_changes" ("id", "specialty_id", "from_status", "to_status", "note", "platform_admin_id")
SELECT gen_random_uuid(), "id", NULL, 'available', 'Seeded by the 028 migration', NULL FROM "specialties" WHERE "slug" = 'dentistry';

INSERT INTO "organization_specialties" ("id", "organization_id", "specialty_id", "is_primary")
SELECT gen_random_uuid(), o."id", s."id", true FROM "organizations" o CROSS JOIN "specialties" s WHERE s."slug" = 'dentistry';

-- ---- DATA STEP 3: feature flags (one per non-essential module key + sub-features), all on; passkey setting ------------
INSERT INTO "feature_flags" ("id", "key", "description", "description_ar", "default_enabled")
SELECT gen_random_uuid(), k, 'Global switch for ' || k, 'مفتاح عام للميزة ' || k, true
FROM unnest(ARRAY[
  'core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance',
  'core.communication.manual','core.communication.automations.basic','core.communication.automations.all',
  'core.segmentation','core.reports','dental.chart','dental.perio','dental.perio.research','dental.perio.3d',
  'clinical.exchange','org.multibranch']) AS k;

INSERT INTO "platform_settings" ("key", "value") VALUES ('passkey_required', 'false'::jsonb);

-- ---- DATA STEP 4: the new permission pairs and their default system-role grants (026 / visit_intake pattern) ---------
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
  (gen_random_uuid(), 'support_access', 'read'),
  (gen_random_uuid(), 'support_access', 'manage'),
  (gen_random_uuid(), 'plan', 'read')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner', 'support_access', 'read', 'all'),
    ('owner', 'support_access', 'manage', 'all'),
    ('owner', 'plan', 'read', 'all'),
    ('admin', 'plan', 'read', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
