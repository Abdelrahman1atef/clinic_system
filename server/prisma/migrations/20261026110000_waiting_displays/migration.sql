-- 044 (MVP v1.42 §8 rule 26; audit 2026-10-25 TEN-01): waiting-hall screen links. The hall TV ran an ordinary staff session;
-- a display link's key opens only the branch's calls feed. Additive: a new table under forced row-level security.
CREATE TABLE "waiting_displays" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "branch_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "key_hash" CHAR(64) NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoked_by" UUID,

    CONSTRAINT "waiting_displays_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "waiting_displays_key_hash_key" ON "waiting_displays"("key_hash");

CREATE INDEX "waiting_displays_organization_id_branch_id_revoked_at_idx" ON "waiting_displays"("organization_id", "branch_id", "revoked_at");

ALTER TABLE "waiting_displays" ADD CONSTRAINT "waiting_displays_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "waiting_displays" ADD CONSTRAINT "waiting_displays_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "waiting_displays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "waiting_displays" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "waiting_displays" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
