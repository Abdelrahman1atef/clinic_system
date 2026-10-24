-- Owner 2026-10-24 (MVP v1.39 §6 rule 34): a person given a first-time password by the operator console must choose
-- their own before any session opens. Additive column, default false (every existing person keeps signing in as before).
ALTER TABLE "identities" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;
