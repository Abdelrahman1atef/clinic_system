-- The session store for the local profile: one table behind the same seam that talks to Redis in the hosted profile.
--
-- **A stale local database keeps both tables.** This migration was renamed in place, and its body *creates* the table rather than renaming it, so a database that
-- applied the earlier head has `auth_session_store` and `auth_sessions` side by side, with a ledger row for each; `rls.test.ts` then fails on the leftover, which is
-- the test doing its job. Fresh installs and CI are unaffected. The fix on a stale local database is to drop the old table by hand and delete its
-- `_prisma_migrations` row; nothing in this migration drops anything.
--
-- 079 (the Postgres-only install). Sessions were the last thing a clinic's own machine needed a second service for, and this is the shape they take when the
-- database is the store. It is a **store**, not a model: the keys are the same strings `auth.constants.ts` already builds (`refresh:<sha256>`,
-- `refresh:grace:<sha256>`, `refresh:used:<sha256>`, `auth:idle:<sid>`, `auth:revoked-before:<id>`, `login:fail:<id>`, `login:lock:<id>`, `reset:<sha256>`),
-- so a reader of either implementation reads the same vocabulary. `kind` is there because a query has to be able to say "the refresh rows for this person"
-- without pattern-matching a key.
--
-- Three things this table has to carry that a Redis key did for free:
--
-- 1. **Expiry.** Every read filters `expires_at > now()`, so an expired row is refused the moment it expires, whether or not the sweep has run. The sweep is
--    housekeeping, never correctness - a test asserts a row past its expiry is refused while it is still in the table.
-- 2. **The per-user index.** Redis kept a set (`refresh:user:<id>`) beside the tokens. Here it is the `user_id` column: `revokeAllRefreshTokens` is one
--    `DELETE ... WHERE user_id = $1 RETURNING`, and the count is a count. This is a change of shape, not a rename, and the index below is what keeps it cheap.
-- 3. **A counter.** `login:fail:<id>` is incremented on every failed attempt and its window slides with each one (`INCR` then `EXPIRE` in the Redis path). The
--    column exists so the Postgres upsert can reset the count **and** the window together when the row has expired: a counter that outlives its window turns a
--    five-minute lockout into a permanent one, and that failure looks like "some people cannot sign in" a week later.
--
-- The table is deliberately absent from `schema.prisma`: it is a store read and written by SQL in `session-store.pg.ts`, the way the queue's tables are owned by
-- pg-boss. Adding a Prisma model would give it two definitions and two owners, and the second one would drift.
--
-- No foreign key to `users`: platform-admin sessions live in the same table and are keyed by an admin id, and a person deleted mid-session must not take the
-- migration's referential integrity down with them. The sweep removes what expires; `revokeAllRefreshTokens` removes the rest.
CREATE TABLE "auth_sessions" (
  "key" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "user_id" TEXT,
  "value" JSONB,
  "counter" INTEGER,
  "expires_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("key")
);

-- `revokeAllRefreshTokens` and `countRefreshTokens` both filter on this column for one person.
CREATE INDEX "auth_sessions_user_id_idx" ON "auth_sessions" ("user_id");

-- The sweep deletes by expiry; without this it is a sequential scan of the whole store every five minutes.
CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions" ("expires_at");

-- A read that has to answer "is this key live" never wants a row it cannot honour, and the planner can use this for both the filter and the sweep.
CREATE INDEX "auth_sessions_kind_expires_at_idx" ON "auth_sessions" ("kind", "expires_at");
