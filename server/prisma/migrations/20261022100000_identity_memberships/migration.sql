-- 035 (MVP v1.31 §6 rules 28–33, research R1–R4, R13): one sign-in per person. `identities` holds the sign-in e-mail,
-- password, second factor and lock-out of a person; a `users` row becomes that person's membership in one clinic.
--
-- rollback-safe: the previous release keeps working against this schema — it reads and writes users.email,
-- users.password_hash and the users factor columns, which all stay (unread by the new release); `identity_id` has a
-- default and a BEFORE INSERT trigger fills it, so the old code's inserts still succeed; the dropped global unique on
-- users.email is enforced by the unique index on identities (lower(email)) through the same trigger. The SET NOT NULL
-- runs after every row was filled. Rollback script: prisma/rollback/20261022100000_identity_memberships.sql.

-- CreateEnum
CREATE TYPE "IdentityStatus" AS ENUM ('active', 'inactive');

-- CreateTable
CREATE TABLE "identities" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT,
    "totp_secret" JSONB,
    "totp_last_step" BIGINT,
    "recovery_codes" JSONB,
    "mfa_enrolled_at" TIMESTAMP(3),
    "status" "IdentityStatus" NOT NULL DEFAULT 'active',
    "last_login_at" TIMESTAMP(3),
    "last_membership_id" UUID,
    "anonymised_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "identities_pkey" PRIMARY KEY ("id")
);

-- One person per e-mail, compared in lower case (stored lower case).
CREATE UNIQUE INDEX "identities_email_lower_key" ON "identities" (lower("email"));

-- Two staff rows whose e-mails differ only by letter case would become one person: stop instead of merging them
-- (node dist/cli/identity-check.js reports them before the deploy).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "users" GROUP BY lower("email") HAVING count(*) > 1) THEN
    RAISE EXCEPTION '035 identity migration: staff e-mails that differ only by case exist — run identity-check and resolve them first';
  END IF;
END
$$;

-- Every staff row gets its person, with the same id (keeps the sealed factor secrets' binding — research R2).
INSERT INTO "identities" ("id", "email", "password_hash", "totp_secret", "totp_last_step", "recovery_codes",
                          "mfa_enrolled_at", "status", "last_login_at", "last_membership_id", "created_at", "updated_at")
SELECT "id", lower("email"), "password_hash", "totp_secret", "totp_last_step", "recovery_codes",
       "mfa_enrolled_at", 'active', "last_login_at", "id", "created_at", CURRENT_TIMESTAMP
FROM "users";

-- The membership's person.
ALTER TABLE "users" ADD COLUMN "identity_id" UUID;
UPDATE "users" SET "identity_id" = "id";
ALTER TABLE "users" ALTER COLUMN "identity_id" SET NOT NULL;
ALTER TABLE "users" ALTER COLUMN "identity_id" SET DEFAULT gen_random_uuid();

-- E-mail unique per clinic (a copy of the identity's), one membership per person per clinic.
DROP INDEX "users_email_key";
CREATE UNIQUE INDEX "users_organization_id_email_key" ON "users"("organization_id", "email");
CREATE UNIQUE INDEX "users_organization_id_identity_id_key" ON "users"("organization_id", "identity_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "identities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- research R13: a staff row created without a known person (every creation path of the previous release, seeds, CLIs,
-- tests) gets its identity here, with the row's id; a row that names an existing identity is a further membership.
-- SECURITY DEFINER: the application role has no access to `identities` at all (below).
CREATE OR REPLACE FUNCTION "users_identity_fill"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "identities" WHERE "id" = NEW."identity_id") THEN
    NEW."identity_id" := NEW."id";
    INSERT INTO "identities" ("id", "email", "password_hash", "totp_secret", "totp_last_step", "recovery_codes",
                              "mfa_enrolled_at", "status", "last_login_at", "last_membership_id", "created_at", "updated_at")
    VALUES (NEW."id", lower(NEW."email"), NEW."password_hash", NEW."totp_secret", NEW."totp_last_step",
            NEW."recovery_codes", NEW."mfa_enrolled_at", 'active', NEW."last_login_at", NEW."id", CURRENT_TIMESTAMP,
            CURRENT_TIMESTAMP);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "users_identity_fill" BEFORE INSERT ON "users"
FOR EACH ROW EXECUTE FUNCTION "users_identity_fill"();

-- research R3/R13: identities are platform-level — the application role (row-level security) never reads them; only the
-- audited cross-organisation role does (prisma/roles.sql and cli/db-roles.ts repeat this after their blanket grant).
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') THEN
    EXECUTE 'REVOKE ALL ON TABLE "identities" FROM clinic_app';
  END IF;
END
$$;
