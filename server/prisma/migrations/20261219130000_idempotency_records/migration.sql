-- 079 (#286): the answer to a completed operation, kept where a repeat call can find it.
--
-- This is not a lock and not a claim: nothing is held and nothing is released - the value is the point. `runtime_locks`
-- (#270) deliberately has no value column for exactly that reason, so this is its own table rather than a third kind of row.
--
-- Three properties, and each is a decision rather than a default:
--
--   * `key` is the whole identity. The caller composes it (the sandbox gateway writes `pay:sbx:idem:<operation>:<key>`), so a
--     charge and a refund with the same provider key never collide.
--   * `result` NULL means "taken, not finished". A second caller that finds a NULL result must not run the operation again -
--     it waits for the answer or refuses. A row with a result is answered from the row.
--   * `expires_at` is retention, not a lease: a row past it is taken over (the operation may run again), which is what keeps
--     the table bounded and matches the 30-day window the Redis key had.
--
-- The clock is the database's, for the same reason `runtime_locks` uses it: two servers with drifting clocks must not disagree
-- about whether a record has expired.
CREATE TABLE "idempotency_records" (
  "key" TEXT NOT NULL,
  "result" JSONB,
  -- The claimant's token, the same idea as `runtime_locks.owner`: the write of the answer and the release after a failure are both conditional on it, so a run
  -- that outlived its retention cannot overwrite a record another caller has taken over, and a run that threw cannot delete that caller's claim. A token rather
  -- than the expiry timestamp, because the timestamp goes through a JavaScript `Date` and loses the microseconds Postgres stored - a guard that compares the
  -- two is a guard that never matches (found by the replay case, which then polled for two seconds and refused a call that had already succeeded).
  "claim" UUID NOT NULL DEFAULT gen_random_uuid(),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "expires_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("key")
);

-- The retention sweep deletes rows that have expired; without this it scans the table.
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records" ("expires_at");

-- The same role the session, rate-limit and lock stores use: these are infrastructure keyed globally, not tenant rows, so the
-- grant is the scope. The role is created by 20261218233000_store_role_grants.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "idempotency_records" TO app_session_store;
