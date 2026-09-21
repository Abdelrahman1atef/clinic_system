-- 003 rbac-permissions (spec §6, §20, App. A)
-- Part 1: rename the ten PascalCase tables to snake_case plural IN PLACE (no data movement).
-- Every constraint and index is renamed to the name Prisma derives from the new table name so that
-- `prisma migrate diff` reports no drift afterwards.

ALTER TABLE "Organization" RENAME TO "organizations";
ALTER TABLE "organizations" RENAME CONSTRAINT "Organization_pkey" TO "organizations_pkey";

ALTER TABLE "Branch" RENAME TO "branches";
ALTER TABLE "branches" RENAME CONSTRAINT "Branch_pkey" TO "branches_pkey";

ALTER TABLE "User" RENAME TO "users";
ALTER TABLE "users" RENAME CONSTRAINT "User_pkey" TO "users_pkey";
ALTER INDEX "User_email_key" RENAME TO "users_email_key";

ALTER TABLE "Role" RENAME TO "roles";
ALTER TABLE "roles" RENAME CONSTRAINT "Role_pkey" TO "roles_pkey";

ALTER TABLE "Room" RENAME TO "rooms";
ALTER TABLE "rooms" RENAME CONSTRAINT "Room_pkey" TO "rooms_pkey";

ALTER TABLE "WorkingHours" RENAME TO "working_hours";
ALTER TABLE "working_hours" RENAME CONSTRAINT "WorkingHours_pkey" TO "working_hours_pkey";

ALTER TABLE "Holiday" RENAME TO "holidays";
ALTER TABLE "holidays" RENAME CONSTRAINT "Holiday_pkey" TO "holidays_pkey";

ALTER TABLE "Service" RENAME TO "services";
ALTER TABLE "services" RENAME CONSTRAINT "Service_pkey" TO "services_pkey";

ALTER TABLE "Patient" RENAME TO "patients";
ALTER TABLE "patients" RENAME CONSTRAINT "Patient_pkey" TO "patients_pkey";
ALTER INDEX "Patient_patient_number_key" RENAME TO "patients_patient_number_key";

ALTER TABLE "Appointment" RENAME TO "appointments";
ALTER TABLE "appointments" RENAME CONSTRAINT "Appointment_pkey" TO "appointments_pkey";
ALTER INDEX "Appointment_appointment_number_key" RENAME TO "appointments_appointment_number_key";

-- Foreign keys keep working across renames; only their names change.
ALTER TABLE "branches" RENAME CONSTRAINT "Branch_organization_id_fkey" TO "branches_organization_id_fkey";
ALTER TABLE "users" RENAME CONSTRAINT "User_organization_id_fkey" TO "users_organization_id_fkey";
ALTER TABLE "users" RENAME CONSTRAINT "User_branch_id_fkey" TO "users_branch_id_fkey";
ALTER TABLE "roles" RENAME CONSTRAINT "Role_organization_id_fkey" TO "roles_organization_id_fkey";
ALTER TABLE "rooms" RENAME CONSTRAINT "Room_branch_id_fkey" TO "rooms_branch_id_fkey";
ALTER TABLE "working_hours" RENAME CONSTRAINT "WorkingHours_branch_id_fkey" TO "working_hours_branch_id_fkey";
ALTER TABLE "holidays" RENAME CONSTRAINT "Holiday_branch_id_fkey" TO "holidays_branch_id_fkey";
ALTER TABLE "services" RENAME CONSTRAINT "Service_branch_id_fkey" TO "services_branch_id_fkey";
ALTER TABLE "patients" RENAME CONSTRAINT "Patient_branch_id_fkey" TO "patients_branch_id_fkey";
ALTER TABLE "appointments" RENAME CONSTRAINT "Appointment_branch_id_fkey" TO "appointments_branch_id_fkey";
ALTER TABLE "appointments" RENAME CONSTRAINT "Appointment_patient_id_fkey" TO "appointments_patient_id_fkey";
ALTER TABLE "appointments" RENAME CONSTRAINT "Appointment_provider_id_fkey" TO "appointments_provider_id_fkey";
ALTER TABLE "appointments" RENAME CONSTRAINT "Appointment_room_id_fkey" TO "appointments_room_id_fkey";
ALTER TABLE "appointments" RENAME CONSTRAINT "Appointment_service_id_fkey" TO "appointments_service_id_fkey";

-- Part 2: RBAC tables (spec §6 Permission, RolePermission, UserRole) and the §20 scope qualifier.
CREATE TYPE "PermissionScope" AS ENUM ('all', 'own', 'summary', 'financial');

ALTER TABLE "roles" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Legacy bootstrap slug becomes the spec's Owner role before the uniqueness constraint lands.
UPDATE "roles" SET slug = 'owner', name = 'Owner', is_system = true WHERE slug = 'super_admin';

CREATE UNIQUE INDEX "roles_organization_id_slug_key" ON "roles"("organization_id", "slug");

CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "resource" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "role_permissions" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "scope" "PermissionScope" NOT NULL DEFAULT 'all',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

CREATE TABLE "user_roles" (
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role_id")
);

CREATE UNIQUE INDEX "permissions_resource_action_key" ON "permissions"("resource", "action");
CREATE INDEX "role_permissions_permission_id_idx" ON "role_permissions"("permission_id");
CREATE INDEX "user_roles_role_id_idx" ON "user_roles"("role_id");

ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The permission catalogue and the six system roles per organisation are provisioned by the
-- application (server boot / `npm run seed`) from config/permissions.ts — see research.md R6.
