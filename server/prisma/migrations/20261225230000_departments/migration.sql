-- 079 WP-12 T080-01 (G44, FR-040): departments, the people in them, and the services they offer.
--
-- Additive and backfill-free: three tables, no column added to anything that exists, and no existing query gains a
-- department predicate. An organisation with no departments therefore behaves exactly as it does today, which is the
-- property the package is built to preserve rather than to test into existence.
--
-- A department belongs to one branch by its column. The member join carries no branch_id on purpose: the branch is the
-- department's, and a copy would duplicate what `user_branches` already owns and drift from it. The service refuses a
-- membership unless the person works in that branch, and refuses a service that belongs to another branch - both are
-- cross-branch leak guards enforced in the service, because neither is expressible as a single-column foreign key.
CREATE TYPE "DepartmentStatus" AS ENUM ('active', 'inactive');

CREATE TABLE "departments" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "name" varchar(120) NOT NULL,
  "name_ar" varchar(120),
  "status" "DepartmentStatus" NOT NULL DEFAULT 'active',
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "department_members" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "department_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "department_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "department_services" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "department_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "department_services_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "departments_branch_id_name_key" ON "departments"("branch_id", "name");
CREATE INDEX "departments_organization_id_branch_id_idx" ON "departments"("organization_id", "branch_id");
CREATE UNIQUE INDEX "department_members_department_id_user_id_key" ON "department_members"("department_id", "user_id");
CREATE UNIQUE INDEX "department_services_department_id_service_id_key" ON "department_services"("department_id", "service_id");

ALTER TABLE "departments" ADD CONSTRAINT "departments_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "departments" ADD CONSTRAINT "departments_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "department_services" ADD CONSTRAINT "department_services_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "department_services" ADD CONSTRAINT "department_services_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "department_services" ADD CONSTRAINT "department_services_service_id_fkey"
  FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "departments" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "departments" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "department_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "department_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "department_members" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "department_members" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "department_services" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "department_services" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "department_services" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "department_services" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- Three single-column foreign keys between tenant tables: each needs its parent-tenant guard, which the helper adds and
-- checks against the rows already present. This is the same call every guarded table in the schema makes.
SELECT public.ensure_parent_tenant_guards();
