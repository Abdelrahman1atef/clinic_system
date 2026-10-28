-- 052 (MVP v1.50 §5, §12 rules 38–39, §19, §20; the dentist's feedback of 2026-10-27 items 1–3, owner decisions 2026-10-28):
-- the bill hand-off. The route of an invoice (`invoices.bill_as` — the patient's coverage or cash, §12 rule 16), more than one
-- live invoice per visit with at most one draft (the supplementary invoice of §12 rule 39), the clinic's free follow-up
-- allowance (`organizations.free_follow_ups`, §9 rule 23) and the new pair `invoices:send` with the grants of existing
-- organisations. No new table or row-level-security policy (both tables already have their forced policies).
--
-- rollback-safe: additive columns (the enum column has a default, the allowance is nullable — existing clinics keep NULL =
-- no limit, today's rule; only clinics created afterwards start with 1, set by the application). The unique index narrows from
-- "one live invoice per visit" to "one draft per visit": the previous release still gets its unique violation on a second
-- draft and reads a visit's invoice with findFirst, which is right until a visit holds a supplementary invoice — roll back
-- only before the first one (specs/052-bill-handoff/quickstart.md). prisma/rollback/20261029130000_bill_handoff.sql puts the
-- index, the columns and the grants back.

-- ---- §12 rule 16 (v1.50): the route an invoice is billed by -------------------------------------------------------------
CREATE TYPE "InvoiceBillAs" AS ENUM ('coverage', 'cash');

ALTER TABLE "invoices" ADD COLUMN "bill_as" "InvoiceBillAs" NOT NULL DEFAULT 'coverage';

-- ---- §12 rule 39, §19 (v1.50): at most one draft per visit; a visit may hold several live invoices ---------------------
DROP INDEX "invoices_encounter_live_key";

CREATE UNIQUE INDEX "invoices_encounter_draft_key" ON "invoices"("encounter_id") WHERE "encounter_id" IS NOT NULL AND "status" = 'draft';

CREATE INDEX "invoices_encounter_id_idx" ON "invoices"("encounter_id");

-- ---- §5, §9 rule 23 (v1.50): free follow-ups in the window before the next visit is a new consultation ------------------
-- NULL = no limit. No default here: existing clinics keep NULL (no clinic suddenly charges a consultation it did not choose);
-- the application creates every new clinic with 1 (organization.constants NEW_CLINIC_FREE_FOLLOW_UPS).
ALTER TABLE "organizations" ADD COLUMN "free_follow_ups" SMALLINT;

ALTER TABLE "organizations" ADD CONSTRAINT "organizations_free_follow_ups_check"
  CHECK ("free_follow_ups" IS NULL OR ("free_follow_ups" >= 1 AND "free_follow_ups" <= 20));

-- ---- DATA STEP 1: the `invoices:send` permission ---------------------------------------------------------------------------
-- New organisations get it, and its default grants, from config/permissions.ts.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'invoices', 'send')
ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEP 2: every existing organisation's system roles ---------------------------------------------------------------
-- Row-level security applies to the migration's role too (FORCE): each organisation's roles are read and written as that
-- organisation. The system Owner and Admin send any visit's bill (all), the system Doctor their own visits' (a); the
-- Assistant, the Receptionist, the Accountant and custom roles get none (the Owner grants it in Roles). Idempotent.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", g."scope"::"PermissionScope"
    FROM (VALUES ('owner', 'all'), ('admin', 'all'), ('doctor', 'own')) AS g ("slug", "scope")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = 'invoices' AND p."action" = 'send'
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
