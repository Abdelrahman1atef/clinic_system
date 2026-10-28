-- 049 (MVP v1.47 §5 SR2–SR4, SR8–SR9; owner decisions 2026-10-28): setup readiness. A consultation fee "not set" is not 0:
-- the clinic's default fees become optional (NULL = not chosen, no default — a new clinic starts with both NULL and is asked
-- for them on its *Finish setup* list); the billing settings' first confirmation (`billing_confirmed_at`, stamped by the first
-- save of *Billing settings*); the sign-up's "Do you also treat patients?" kept on the pending sign-up until it is verified.
-- No new table, index, permission or row-level-security policy.
-- rollback-safe: the previous release reads the default fees as numbers (it calls toString() on them) — run
-- prisma/rollback/20261029100000_setup_readiness.sql (NULL → 0, NOT NULL, DEFAULT 0, the new columns dropped) before redeploying it.
ALTER TABLE "organizations" ALTER COLUMN "default_new_consultation_fee" DROP NOT NULL, ALTER COLUMN "default_new_consultation_fee" DROP DEFAULT;
ALTER TABLE "organizations" ALTER COLUMN "default_follow_up_fee" DROP NOT NULL, ALTER COLUMN "default_follow_up_fee" DROP DEFAULT;

ALTER TABLE "organizations" ADD COLUMN "billing_confirmed_at" TIMESTAMP(3);

ALTER TABLE "pending_signups" ADD COLUMN "owner_is_provider" BOOLEAN NOT NULL DEFAULT false;

-- ---- DATA STEP (§5 SR9, owner decision D1 = A): existing clinics ---------------------------------------------------------
-- A default fee of exactly 0 was the old column default, never a choice anyone made: it becomes "not set" and the clinic is
-- asked once. Any other value stays; providers' own fees stay (an empty box always sent NULL, so a stored 0 was typed).
-- The billing settings count as confirmed from the earliest of their first recorded save, the first issued invoice and the
-- first payment — none of them = not confirmed. Row-level security applies to the migration's role too (FORCE): each
-- organisation is read and written as that organisation.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);
    UPDATE "organizations" o
    SET "default_new_consultation_fee" = NULLIF(o."default_new_consultation_fee", 0),
        "default_follow_up_fee" = NULLIF(o."default_follow_up_fee", 0),
        "billing_confirmed_at" = COALESCE(o."billing_confirmed_at", LEAST(
          (SELECT min(a."created_at") FROM "audit_logs" a WHERE a."organization_id" = org."id" AND a."entity_type" = 'billing_settings'),
          (SELECT min(i."issued_at") FROM "invoices" i WHERE i."organization_id" = org."id" AND i."issued_at" IS NOT NULL),
          (SELECT min(p."created_at") FROM "payments" p WHERE p."organization_id" = org."id")
        ))
    WHERE o."id" = org."id";
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
