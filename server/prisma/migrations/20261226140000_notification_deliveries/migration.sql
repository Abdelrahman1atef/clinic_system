-- 079 WP-14 T096 (NOTIFY-09): what a surface outside the session was handed, per installation.
--
-- The row has no retention clock of its own: it is the child of a notification and means nothing without it, so the cascade removes it. The notification's
-- clock stays the only one, and an unread notification is never pruned - so its delivery rows live exactly as long as it does, which is the point.
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "surface" VARCHAR(120) NOT NULL,
    "delivered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- One handover per notification and surface: a second poll, or a restart, finds the row and shows nothing again.
CREATE UNIQUE INDEX "notification_deliveries_notification_id_surface_key" ON "notification_deliveries"("notification_id", "surface");
-- Named under the 63-byte limit: the generated name is 64, and Postgres would truncate it to a name Prisma does not expect (drift on a table with none).
CREATE INDEX "notification_deliveries_org_surface_delivered_idx" ON "notification_deliveries"("organization_id", "surface", "delivered_at");

ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- The cascade the classification names: a deleted notification takes its handovers with it, and there is no other clock on this table.
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey"
  FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 028 (R1): the tenant policy, like every clinic table. An installation's handovers are the clinic's rows, not the platform's.
ALTER TABLE "notification_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification_deliveries" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "notification_deliveries" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- The composite keys a handover carries are single-column into two tenant tables, so the parent-tenant guard is what keeps a handover from naming another
-- clinic's notification.
SELECT public.ensure_parent_tenant_guards();
