-- 079 WP-07 T067-01: a capability a clinic holds by right rather than by plan (`data-model.md` §2, option B).
CREATE TABLE "feature_grants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "feature_key" VARCHAR(80) NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "scope" VARCHAR(20) NOT NULL DEFAULT 'organization',
    "starts_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(6),
    "origin" VARCHAR(20) NOT NULL,
    "origin_ref" VARCHAR(120),
    "version_rights" VARCHAR(80),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "superseded_by" UUID,
    "reason" VARCHAR(500) NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_grants_pkey" PRIMARY KEY ("id")
);

-- Both directions, because one direction leaves a contradiction legal: a permanent grant has no expiry, and only a permanent grant may lack one. The
-- nullable column therefore cannot become a shortcut for "an override without an expiry", and "permanent until March" cannot exist.
ALTER TABLE "feature_grants" ADD CONSTRAINT "feature_grants_permanent_only_unbounded"
    CHECK (("kind" = 'permanent') = ("ends_at" IS NULL));

-- No cascade: this table is KEEP, so the row outlives the clinic the tombstone still has to describe. The export runs before the delete.
ALTER TABLE "feature_grants" ADD CONSTRAINT "feature_grants_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON UPDATE CASCADE;

CREATE UNIQUE INDEX "feature_grants_organization_id_feature_key_scope_revision_key"
    ON "feature_grants"("organization_id", "feature_key", "scope", "revision");
CREATE INDEX "feature_grants_organization_id_feature_key_idx"
    ON "feature_grants"("organization_id", "feature_key");
-- One live grant per capability and scope: history is kept by superseding, never by deleting.
CREATE UNIQUE INDEX "feature_grants_one_live" ON "feature_grants"("organization_id", "feature_key", "scope")
    WHERE "superseded_by" IS NULL;

-- 028 (R1): the tenant policy, like every clinic table. A clinic's grants are the clinic's rows, not the platform's.
ALTER TABLE "feature_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "feature_grants" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "feature_grants" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "feature_grants" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
