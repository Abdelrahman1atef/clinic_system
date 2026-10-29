-- 049 rollback (MVP v1.47 §5 SR2–SR3; docs/operations/release-rollback.md): restores the shape before
-- 20261029100000_setup_readiness. Run as the database owner with psql (`psql -v ON_ERROR_STOP=1 -1 -f …` — one transaction),
-- then deploy the previous release. A default fee not set reads as 0 again (the previous release's "no fee"); the billing
-- settings' confirmation time and the sign-up's "Do you also treat patients?" answer are dropped. `-- @@` separates
-- statements (tests/migrations/setup-readiness.test.ts).

DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);
    UPDATE "organizations"
    SET "default_new_consultation_fee" = COALESCE("default_new_consultation_fee", 0),
        "default_follow_up_fee" = COALESCE("default_follow_up_fee", 0)
    WHERE "id" = org."id";
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END
$$;
-- @@
ALTER TABLE "organizations" ALTER COLUMN "default_new_consultation_fee" SET DEFAULT 0, ALTER COLUMN "default_new_consultation_fee" SET NOT NULL;
-- @@
ALTER TABLE "organizations" ALTER COLUMN "default_follow_up_fee" SET DEFAULT 0, ALTER COLUMN "default_follow_up_fee" SET NOT NULL;
-- @@
ALTER TABLE "organizations" DROP COLUMN "billing_confirmed_at";
-- @@
ALTER TABLE "pending_signups" DROP COLUMN "owner_is_provider";
-- @@
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261029100000_setup_readiness';
