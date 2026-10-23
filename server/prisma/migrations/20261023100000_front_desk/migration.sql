-- 037 (MVP v1.33 — the owner's answers D1–D6 to the tester's reception notes): the check-in invoice of an appointment
-- (§12 rule 28), the patient's ID type (§7 rule 13), the clinic's maximum discount (§12 rule 30) and the
-- `invoices:discount` grant (§20 (d)). Additive only.

-- ---- §7 rule 13: the document a patient's ID number comes from --------------------------------------------------
CREATE TYPE "NationalIdType" AS ENUM ('national_id', 'iqama', 'passport', 'border_number');

ALTER TABLE "patients" ADD COLUMN "national_id_type" "NationalIdType";

-- ---- §12 rule 30: the largest invoice-level discount, in percent of the patient share (none = no cap) -------------
ALTER TABLE "organizations" ADD COLUMN "max_discount_pct" DECIMAL(5,2);
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_max_discount_pct_check"
  CHECK ("max_discount_pct" IS NULL OR ("max_discount_pct" >= 0 AND "max_discount_pct" <= 100));

-- ---- §12 rule 28: the check-in invoice — the consultation paid at reception, keyed by its appointment ---------------
ALTER TABLE "invoices" ADD COLUMN "appointment_id" UUID;

CREATE INDEX "invoices_appointment_id_idx" ON "invoices"("appointment_id");

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One live (non-cancelled) invoice per appointment, as `invoices_encounter_live_key` does for a visit.
CREATE UNIQUE INDEX "invoices_appointment_live_key" ON "invoices"("appointment_id") WHERE "appointment_id" IS NOT NULL AND "status" <> 'cancelled';

-- ---- DATA STEP: the `invoices:discount` permission and its default grants on every existing organisation -----------
-- Owner, Admin and Accountant hold it; the Receptionist does not until a clinic grants it in Roles (owner decision D2).
-- New organisations get it from config/permissions.ts.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'invoices', 'discount')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", 'all'::"PermissionScope"
FROM "roles" r
JOIN "permissions" p ON p."resource" = 'invoices' AND p."action" = 'discount'
WHERE r."is_system" = true AND r."slug" IN ('owner', 'admin', 'accountant')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
