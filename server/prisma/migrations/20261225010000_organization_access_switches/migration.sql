-- 079 WP-15 T098-04: the record of an applied access switch. It carries the idempotency key, the direction, the revision it produced and the
-- before/after comparison that was accepted, so a retry can replay the answer and a reviewer can read what the switch was allowed to move.
CREATE TABLE "organization_access_switches" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "idempotency_key" varchar(120) NOT NULL,
  "direction_id" integer NOT NULL,
  "from_state" varchar(2) NOT NULL,
  "to_state" varchar(2) NOT NULL,
  "revision" integer NOT NULL,
  "applied_by" uuid NOT NULL,
  "differences" jsonb NOT NULL,
  "applied_at" timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT "organization_access_switches_pkey" PRIMARY KEY ("id")
);
-- Postgres truncates an identifier at 63 characters, and Prisma names this unique index `..._idempotency_ke_key`. Spelling the truncated name here
-- is what keeps the two in agreement: a 64-character name would be silently shortened by the server and every drift check would report a rename.
CREATE UNIQUE INDEX "organization_access_switches_organization_id_idempotency_ke_key"
  ON "organization_access_switches"("organization_id", "idempotency_key");
CREATE INDEX "organization_access_switches_organization_id_revision_idx"
  ON "organization_access_switches"("organization_id", "revision");

ALTER TABLE "organization_access_switches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_access_switches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "organization_access_switches" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "organization_access_switches" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
