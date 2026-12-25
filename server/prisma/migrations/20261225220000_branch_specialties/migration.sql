-- 079 WP-12 T079-01 (G43, FR-039): a branch's own subset of the organisation's specialties.
--
-- Additive and backfill-free: no row is written, and a branch with no rows offers the organisation's set, so every
-- existing clinic behaves exactly as it did before this migration (absent means inherit).
--
-- The subset rule is the second foreign key, not a convention. `organization_specialties` already carries the unique
-- index `organization_specialties_organization_id_specialty_id_key` on (organization_id, specialty_id), which is exactly
-- the key a composite foreign key can reference: a branch row naming a specialty the organisation does not hold is
-- refused by the database. The same key's ON DELETE CASCADE is what removes a branch's rows when the specialty leaves
-- the organisation, in the deleting statement's own transaction, so a branch that loses its last row falls back to
-- inheriting.
CREATE TABLE "branch_specialties" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "specialty_id" uuid NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "branch_specialties_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "branch_specialties_branch_id_specialty_id_key" ON "branch_specialties"("branch_id", "specialty_id");
CREATE INDEX "branch_specialties_organization_id_branch_id_idx" ON "branch_specialties"("organization_id", "branch_id");

ALTER TABLE "branch_specialties" ADD CONSTRAINT "branch_specialties_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_specialties" ADD CONSTRAINT "branch_specialties_organization_id_specialty_id_fkey"
  FOREIGN KEY ("organization_id", "specialty_id")
  REFERENCES "organization_specialties"("organization_id", "specialty_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "branch_specialties" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_specialties" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_specialties" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "branch_specialties" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- The branch reference is a single-column foreign key between two tenant tables, so it needs its parent-tenant guard like
-- every other one: the helper adds the trigger for this key and checks the rows already present.
SELECT public.ensure_parent_tenant_guards();
