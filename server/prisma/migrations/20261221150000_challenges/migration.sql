-- 079 (#360): the challenge store for the profile that has no Redis.
--
-- A challenge is the five-minute, single-use token between a correct password and the second step of a sign-in: the clinic realm's factor code or factor
-- enrolment, the platform console's, and a passkey ceremony. `shared/challenge.ts` kept them in Redis, and on a clinic's machine there is no Redis - so the first
-- sign-in of the clinic's Owner, which must enrol a second factor, answered `500` and could never be finished.
--
-- The key is the SHA-256 of the token and never the token itself, exactly as the Redis key was: a dump of this table does not hand anyone a live challenge.
-- `expires_at` is the whole of the lifetime; every read filters on it, so an expired row is invisible before it is swept.
--
-- The role is created here when it is absent, for the reason `20261218233000_store_role_grants` records: `db:roles` runs before the migrations on a clinic
-- install and after them in the harness, so both orders have to work. `NOLOGIN` opens nothing; `db:roles` is what gives it a password.
DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_session_store') THEN CREATE ROLE app_session_store NOLOGIN; END IF; END $$;

CREATE TABLE "challenges" (
  "key" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "challenges_pkey" PRIMARY KEY ("key")
);

-- The sweep deletes by expiry; without this it is a sequential scan of every challenge ever issued.
CREATE INDEX "challenges_expires_at_idx" ON "challenges" ("expires_at");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "challenges" TO app_session_store;
