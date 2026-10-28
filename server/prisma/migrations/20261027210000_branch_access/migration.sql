-- 047 (MVP v1.45 §6 rule 35; audit 2026-10-25 TEN-02): branch access. A member works in the branches they are assigned to
-- (`users.branch_id` stays their default and is always one of them); `branches:access_all` (Owner, Admin, Accountant by
-- default) works in every branch. Additive: a new table under forced row-level security, filled from `users.branch_id`, and a
-- permission with its default grants.
CREATE TABLE "user_branches" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "user_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_branches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_branches_user_id_branch_id_key" ON "user_branches"("user_id", "branch_id");

CREATE INDEX "user_branches_organization_id_branch_id_idx" ON "user_branches"("organization_id", "branch_id");

ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "user_branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "user_branches" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- ---- DATA STEP: every member works in their default branch ---------------------------------------------------------------
-- Row-level security applies to the migration's role too (FORCE): each organisation's rows are written as that organisation.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);
    INSERT INTO "user_branches" ("id", "organization_id", "user_id", "branch_id")
    SELECT gen_random_uuid(), u."organization_id", u."id", u."branch_id"
    FROM "users" u
    WHERE u."organization_id" = org."id"
    ON CONFLICT ("user_id", "branch_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;

-- ---- DATA STEP: the `branches:access_all` permission and its default grants on every existing organisation --------------
-- Owner, Admin and Accountant hold it (owner decision 2026-10-27); new organisations get it from config/permissions.ts.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'branches', 'access_all')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", 'all'::"PermissionScope"
FROM "roles" r
JOIN "permissions" p ON p."resource" = 'branches' AND p."action" = 'access_all'
WHERE r."is_system" = true AND r."slug" IN ('owner', 'admin', 'accountant')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
