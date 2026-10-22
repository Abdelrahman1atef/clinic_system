-- 035 rollback (research R8; docs/operations/identity.md): restores the shape before 20261022100000_identity_memberships.
-- Run as the database owner with psql (`psql -v ON_ERROR_STOP=1 -1 -f …` — one transaction), then deploy the previous
-- release. Refuses while an e-mail belongs to several clinics (the previous release allows one person per e-mail):
-- remove the extra memberships first. `-- @@` separates statements (tests/migrations/identity-rollback.test.ts).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "users" GROUP BY lower("email") HAVING count(*) > 1) THEN
    RAISE EXCEPTION '035 rollback: an e-mail now belongs to several clinics — remove the extra memberships first';
  END IF;
END
$$;
-- @@
-- The person's sign-in back onto their (single) staff row: password, second factor, sign-in e-mail.
UPDATE "users" u
SET "password_hash" = COALESCE(i."password_hash", u."password_hash"),
    "totp_secret" = i."totp_secret",
    "totp_last_step" = i."totp_last_step",
    "recovery_codes" = i."recovery_codes",
    "mfa_enrolled_at" = i."mfa_enrolled_at",
    "email" = CASE WHEN i."anonymised_at" IS NULL THEN i."email" ELSE u."email" END
FROM "identities" i
WHERE i."id" = u."identity_id";
-- @@
DROP TRIGGER IF EXISTS "users_identity_fill" ON "users";
-- @@
DROP FUNCTION IF EXISTS "users_identity_fill"();
-- @@
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_identity_id_fkey";
-- @@
DROP INDEX IF EXISTS "users_organization_id_identity_id_key";
-- @@
DROP INDEX IF EXISTS "users_organization_id_email_key";
-- @@
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
-- @@
ALTER TABLE "users" DROP COLUMN "identity_id";
-- @@
DROP TABLE "identities";
-- @@
DROP TYPE "IdentityStatus";
-- @@
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261022100000_identity_memberships';
