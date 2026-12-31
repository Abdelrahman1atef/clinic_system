-- Owner decision 2026-12-30 (Telegram 310508076, three changes on the add-user screen):
--
-- 1. The sign-in name replaces the e-mail as the identifier. `identities.username` is the name a person types at sign-in
--    (lower case, unique across the platform, because the sign-in form asks for nothing else). The e-mail stops being
--    required: it stays as the optional second fact — verification, invitations, password resets — and a clinic may now
--    hold a person with no e-mail at all. `users.username` is the membership's copy, exactly like `users.email` is today.
-- 2. The per-branch staff code: `user_branches.staff_code`. It belongs to the membership *in one branch* (a person who
--    works in two branches carries one code in each), it is unique inside its branch, and it is deliberately not
--    `users.employee_number`, which stays the institution's job number.
-- 3. `audit_logs.actor_staff_code` freezes the code the actor carried in the branch of the operation, so the checklist
--    shows the code of that branch even after the code is changed later.
--
-- rollback-safe: additive. The previous release keeps working against this schema — it reads `users.email`, which stays
-- (only its NOT NULL is lifted, and every existing row still has one); it never writes `username`, `staff_code` or
-- `actor_staff_code`, all of which are nullable; and the `users_identity_fill` trigger keeps accepting a row without a
-- username (it inserts the identity with a NULL username, which the old release never reads). A rollback is the DROP
-- block at the bottom; no existing column, index or policy is dropped by the change itself.

-- ---- 1. the sign-in name ---------------------------------------------------------------------------------------------

ALTER TABLE "identities" ADD COLUMN "username" VARCHAR(40);
ALTER TABLE "identities" ALTER COLUMN "email" DROP NOT NULL;

-- One person per sign-in name, compared in lower case (stored lower case, like the e-mail).
CREATE UNIQUE INDEX "identities_username_lower_key" ON "identities" (lower("username")) WHERE "username" IS NOT NULL;

-- Every existing person keeps signing in exactly as they do today: their name is the part of their e-mail before the @,
-- made unique by numbering. Nobody is asked to learn a new name, and `identities_email_lower_key` still answers for the
-- e-mail, so both the old and the new identifier reach the same person.
--
-- One row at a time, each candidate checked against the names already assigned: numbering per base can collide with a
-- base that is literally someone else's numbered name (`ahmed-2` is both a local part and the second `ahmed`), and a
-- set-based UPDATE would abort the deploy on that row instead of numbering past it. The table holds one row per person
-- on a clinic, so the loop costs nothing.
DO $$
DECLARE
  r    record;
  base text;
  cand text;
  n    int;
BEGIN
  FOR r IN
    SELECT i."id", i."email" FROM "identities" i WHERE i."email" IS NOT NULL ORDER BY i."id"
  LOOP
    base := left(lower(regexp_replace(split_part(r."email", '@', 1), '[^a-zA-Z0-9._-]', '', 'g')), 30);
    -- A local part shorter than three characters, or one that was all punctuation, gets a readable fallback.
    IF length(base) < 3 THEN
      base := 'user-' || left(r."id"::text, 8);
    END IF;
    cand := base;
    n := 2;
    WHILE EXISTS (SELECT 1 FROM "identities" WHERE lower("username") = cand) LOOP
      cand := base || '-' || n::text;
      n := n + 1;
    END LOOP;
    UPDATE "identities" SET "username" = cand WHERE "id" = r."id";
  END LOOP;
END
$$;

ALTER TABLE "users" ADD COLUMN "username" VARCHAR(40);
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;

-- The membership's copy, from its person (the same value the trigger below will keep in step).
UPDATE "users" u SET "username" = i."username" FROM "identities" i WHERE i."id" = u."identity_id";

-- A sign-in name is unique inside one clinic too (the row a clinic lists), and the e-mail index now tolerates NULL.
CREATE UNIQUE INDEX "users_organization_id_username_lower_key" ON "users" ("organization_id", lower("username")) WHERE "username" IS NOT NULL;

-- The trigger that opens a person for a staff row the application inserts (seeds, CLIs, tests, the invitation path):
-- it now carries the sign-in name as well, and accepts a row with no e-mail.
CREATE OR REPLACE FUNCTION "users_identity_fill"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "identities" WHERE "id" = NEW."identity_id") THEN
    NEW."identity_id" := NEW."id";
    INSERT INTO "identities" ("id", "username", "email", "password_hash", "totp_secret", "totp_last_step", "recovery_codes",
                              "mfa_enrolled_at", "status", "last_login_at", "last_membership_id", "created_at", "updated_at")
    VALUES (NEW."id", lower(NEW."username"), lower(NEW."email"), NEW."password_hash", NEW."totp_secret", NEW."totp_last_step",
            NEW."recovery_codes", NEW."mfa_enrolled_at", 'active', NEW."last_login_at", NEW."id", CURRENT_TIMESTAMP,
            CURRENT_TIMESTAMP);
  END IF;
  RETURN NEW;
END
$$;

-- Every function a migration creates is granted in the same migration (tests/architecture/function-grants.test.ts):
-- `users_identity_fill` is called by the trigger, and the application role inserts the rows that fire it.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION "users_identity_fill"() TO clinic_app';
  END IF;
END
$$;

-- ---- 2. the staff code of a branch -----------------------------------------------------------------------------------

ALTER TABLE "user_branches" ADD COLUMN "staff_code" VARCHAR(30);

-- One code per branch: two people in the same branch cannot answer to the same code (case-insensitive), and the same
-- code may exist in another branch, which is the whole point of a per-branch code.
CREATE UNIQUE INDEX "user_branches_branch_id_staff_code_lower_key"
  ON "user_branches" ("branch_id", lower("staff_code")) WHERE "staff_code" IS NOT NULL;

-- A code is never blank and never carries surrounding spaces (the service trims too; this is the guarantee).
ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_staff_code_not_blank"
  CHECK ("staff_code" IS NULL OR ("staff_code" = btrim("staff_code") AND "staff_code" <> ''));

-- ---- 3. the code the checklist shows ---------------------------------------------------------------------------------

ALTER TABLE "audit_logs" ADD COLUMN "actor_staff_code" VARCHAR(30);

-- No backfill: an entry written before this release recorded the actor and the branch, and the checklist reads the code
-- from those two facts for such a row (see audit.repository `findMany`), so history keeps showing a code without this
-- column ever being rewritten.

-- rollback (run by hand, never automatically): the three DROP COLUMN statements, the two DROP INDEX statements, the
-- restored `users_identity_fill` from 20261022100000, and SET NOT NULL on identities.email / users.email — which only
-- succeeds after every row without an e-mail was given one.
