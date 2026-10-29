-- 052 rollback (MVP v1.50 §12 rules 38–39, §20; docs/operations/release-rollback.md): undoes 20261029130000_bill_handoff.
-- Run as the database owner with psql (`psql -v ON_ERROR_STOP=1 -1 -f …` — one transaction), then deploy the previous release.
-- Only before the first supplementary invoice: the old index allows one live invoice per visit, so the index step below fails
-- while a visit holds two (cancel the supplementary draft, or keep the release). The `invoices:send` grants and permission are
-- removed, the route column and the allowance are dropped (a clinic's chosen allowance is lost — record it first).
-- `-- @@` separates statements (tests/migrations/bill-handoff-grants.test.ts).

DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);
    DELETE FROM "role_permissions" rp
    USING "roles" r, "permissions" p
    WHERE r."id" = rp."role_id" AND r."organization_id" = org."id"
      AND p."id" = rp."permission_id" AND p."resource" = 'invoices' AND p."action" = 'send';
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END
$$;
-- @@
DELETE FROM "permissions" WHERE "resource" = 'invoices' AND "action" = 'send';
-- @@
DROP INDEX IF EXISTS "invoices_encounter_draft_key";
-- @@
DROP INDEX IF EXISTS "invoices_encounter_id_idx";
-- @@
CREATE UNIQUE INDEX "invoices_encounter_live_key" ON "invoices"("encounter_id") WHERE "encounter_id" IS NOT NULL AND "status" <> 'cancelled';
-- @@
ALTER TABLE "invoices" DROP COLUMN IF EXISTS "bill_as";
-- @@
DROP TYPE IF EXISTS "InvoiceBillAs";
-- @@
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_free_follow_ups_check";
-- @@
ALTER TABLE "organizations" DROP COLUMN IF EXISTS "free_follow_ups";
-- @@
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261029130000_bill_handoff';
