-- 034 (MVP v1.30 §25 part 4): tenant data lifecycle and domains — exports, deletions, data-subject requests, former
-- address names, custom domains, restore drills; row-level security; permissions and the custom-domain module.

-- CreateEnum
CREATE TYPE "TenantExportStatus" AS ENUM ('queued', 'preparing', 'ready', 'failed', 'expired');

-- CreateEnum
CREATE TYPE "TenantDeletionStatus" AS ENUM ('scheduled', 'confirmed', 'running', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "DeletionCopy" AS ENUM ('export_downloaded', 'kept_elsewhere');

-- CreateEnum
CREATE TYPE "DataRequestType" AS ENUM ('access', 'correction', 'erasure', 'objection');

-- CreateEnum
CREATE TYPE "DataRequestChannel" AS ENUM ('in_person', 'phone', 'email', 'whatsapp', 'letter', 'other');

-- CreateEnum
CREATE TYPE "DataRequestStatus" AS ENUM ('received', 'in_progress', 'completed', 'refused');

-- CreateEnum
CREATE TYPE "DataRequestAction" AS ENUM ('created', 'status_changed', 'extended', 'note');

-- CreateEnum
CREATE TYPE "TenantDomainStatus" AS ENUM ('pending', 'active', 'disabled');

-- CreateEnum
CREATE TYPE "TenantDomainDisabledReason" AS ENUM ('operator', 'verification_lost', 'removed');

-- CreateEnum
CREATE TYPE "RestoreDrillResult" AS ENUM ('passed', 'failed');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "slug_changed_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "organization_slug_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "slug" VARCHAR(40) NOT NULL,
    "replaced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_slug_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_exports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "requested_by_user_id" UUID,
    "requested_by_admin_id" UUID,
    "status" "TenantExportStatus" NOT NULL DEFAULT 'queued',
    "progress" SMALLINT NOT NULL DEFAULT 0,
    "storage_key" VARCHAR(300),
    "size_bytes" BIGINT,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "ready_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "removed_at" TIMESTAMP(3),
    "last_downloaded_at" TIMESTAMP(3),
    "download_count" INTEGER NOT NULL DEFAULT 0,
    "error" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_exports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_deletions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "scheduled_for" DATE NOT NULL,
    "retention_ends_at" TIMESTAMP(3) NOT NULL,
    "scheduled_by_admin_id" UUID NOT NULL,
    "scheduled_reason" VARCHAR(300) NOT NULL,
    "owner_confirmed_by_user_id" UUID,
    "owner_confirmed_at" TIMESTAMP(3),
    "owner_copy" "DeletionCopy",
    "status" "TenantDeletionStatus" NOT NULL DEFAULT 'scheduled',
    "cancelled_at" TIMESTAMP(3),
    "cancelled_reason" VARCHAR(300),
    "cancelled_by_admin_id" UUID,
    "step" VARCHAR(60),
    "result_counts" JSONB NOT NULL DEFAULT '{}',
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_subject_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "patient_id" UUID,
    "patient_file_number" VARCHAR(40),
    "requester_name" VARCHAR(120),
    "type" "DataRequestType" NOT NULL,
    "channel" "DataRequestChannel" NOT NULL,
    "received_at" DATE NOT NULL,
    "due_at" DATE NOT NULL,
    "extended_at" TIMESTAMP(3),
    "extension_reason" VARCHAR(500),
    "status" "DataRequestStatus" NOT NULL DEFAULT 'received',
    "decision_reason" VARCHAR(500),
    "notes" VARCHAR(1000),
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "decided_at" TIMESTAMP(3),
    "reminded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_subject_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_subject_request_events" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "action" "DataRequestAction" NOT NULL,
    "from_status" "DataRequestStatus",
    "to_status" "DataRequestStatus",
    "reason" VARCHAR(500),
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_subject_request_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_domains" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "host" VARCHAR(253) NOT NULL,
    "verification_token" VARCHAR(64) NOT NULL,
    "status" "TenantDomainStatus" NOT NULL DEFAULT 'pending',
    "verified_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "check_failures" SMALLINT NOT NULL DEFAULT 0,
    "disabled_reason" "TenantDomainDisabledReason",
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "restore_drills" (
    "id" UUID NOT NULL,
    "performed_on" DATE NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "result" "RestoreDrillResult" NOT NULL,
    "notes" VARCHAR(1000),
    "recorded_by_admin_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restore_drills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organization_slug_history_slug_key" ON "organization_slug_history"("slug");

-- CreateIndex
CREATE INDEX "organization_slug_history_organization_id_idx" ON "organization_slug_history"("organization_id");

-- CreateIndex
CREATE INDEX "tenant_exports_organization_id_created_at_idx" ON "tenant_exports"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tenant_exports_status_ready_at_idx" ON "tenant_exports"("status", "ready_at");

-- CreateIndex
CREATE INDEX "tenant_deletions_organization_id_created_at_idx" ON "tenant_deletions"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tenant_deletions_status_scheduled_for_idx" ON "tenant_deletions"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "data_subject_requests_organization_id_status_due_at_idx" ON "data_subject_requests"("organization_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "data_subject_request_events_request_id_created_at_idx" ON "data_subject_request_events"("request_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_domains_host_key" ON "tenant_domains"("host");

-- CreateIndex
CREATE INDEX "tenant_domains_organization_id_idx" ON "tenant_domains"("organization_id");

-- CreateIndex
CREATE INDEX "tenant_domains_status_idx" ON "tenant_domains"("status");

-- CreateIndex
CREATE INDEX "restore_drills_performed_on_idx" ON "restore_drills"("performed_on" DESC);

-- AddForeignKey
ALTER TABLE "organization_slug_history" ADD CONSTRAINT "organization_slug_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_exports" ADD CONSTRAINT "tenant_exports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_deletions" ADD CONSTRAINT "tenant_deletions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_subject_request_events" ADD CONSTRAINT "data_subject_request_events_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "data_subject_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_domains" ADD CONSTRAINT "tenant_domains_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- hand-written ------------------------------------------------------------------------------------------------
-- One queued or preparing export, and one open deletion, per organisation (§25 L2, L5).
CREATE UNIQUE INDEX "tenant_exports_one_active" ON "tenant_exports"("organization_id") WHERE "status" IN ('queued', 'preparing');
CREATE UNIQUE INDEX "tenant_deletions_one_open" ON "tenant_deletions"("organization_id") WHERE "status" IN ('scheduled', 'confirmed', 'running');
ALTER TABLE "tenant_exports" ADD CONSTRAINT "tenant_exports_progress_range" CHECK ("progress" BETWEEN 0 AND 100);
ALTER TABLE "restore_drills" ADD CONSTRAINT "restore_drills_duration_positive" CHECK ("duration_minutes" > 0);
ALTER TABLE "data_subject_request_events" ADD CONSTRAINT "data_subject_request_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security (028 pattern). restore_drills is platform-level (exempt); tenant_deletions is read across clinics
-- by the console and the lifecycle job through the audited bypass role.
ALTER TABLE "organization_slug_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_slug_history" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "organization_slug_history" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "tenant_exports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_exports" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_exports" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "tenant_deletions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_deletions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_deletions" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "data_subject_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "data_subject_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "data_subject_requests" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "data_subject_request_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "data_subject_request_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "data_subject_request_events" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "tenant_domains" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_domains" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_domains" FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- ---- DATA STEP 1: permissions and their default grants on every existing organisation's system roles -----------------
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
  (gen_random_uuid(), 'tenant_data', 'export'),
  (gen_random_uuid(), 'tenant_data', 'delete_confirm'),
  (gen_random_uuid(), 'data_requests', 'read'),
  (gen_random_uuid(), 'data_requests', 'write'),
  (gen_random_uuid(), 'domains', 'read'),
  (gen_random_uuid(), 'domains', 'write')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner', 'tenant_data', 'export', 'all'),
    ('owner', 'tenant_data', 'delete_confirm', 'all'),
    ('owner', 'data_requests', 'read', 'all'),
    ('owner', 'data_requests', 'write', 'all'),
    ('admin', 'data_requests', 'read', 'all'),
    ('admin', 'data_requests', 'write', 'all'),
    ('owner', 'domains', 'read', 'all'),
    ('owner', 'domains', 'write', 'all'),
    ('admin', 'domains', 'read', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- ---- DATA STEP 2: the custom-domain module on the Enterprise placeholder plan (decision D9 pending) -------------------
UPDATE "plans" SET "module_keys" = array_append("module_keys", 'org.custom_domains')
WHERE "code" = 'enterprise' AND NOT ('org.custom_domains' = ANY("module_keys"));
