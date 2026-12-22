-- 079 (#387): the monthly plan-limit notice is claimed here, so a clinic's own machine still sends it once a month.
--
-- The claim was `SET NX` in Redis. The local profile has no Redis, so the claim threw, the catch answered "already claimed",
-- and the notice was never sent - while the limit itself kept applying from the database. The person who found out was
-- whoever's message was refused, not the Owner.
--
-- It is a tenant row rather than a row in `idempotency_records`: that table has no RLS and no organisation column, and its
-- exemption rests on the answers in it not being tenant data, which a claim naming an organisation and a month is not. The
-- unique key is the claim - the insert either wins or conflicts, and a conflict means somebody else has this month.
--
-- No foreign key to organizations, deliberately: the row is classified for deletion with the clinic in
-- src/shared/tenant-tables.ts, and a new foreign key here would add a second naming disagreement to
-- prisma/schema-drift-baseline.json - which is a decision for the drift owner, not a side effect of a notice claim.
CREATE TABLE "limit_notice_claims" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "month" varchar(7) NOT NULL,
  "tag" varchar(40) NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "limit_notice_claims_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "limit_notice_claims_organization_id_month_tag_key" UNIQUE ("organization_id", "month", "tag")
);

ALTER TABLE "limit_notice_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "limit_notice_claims" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "limit_notice_claims" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "limit_notice_claims" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
