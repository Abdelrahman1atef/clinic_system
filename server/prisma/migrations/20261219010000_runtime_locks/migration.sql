-- 079 (#270): the claims and cross-process locks, in the database the clinic already has.
--
-- A claim is a row with an owner and an expiry; a lock is the same row with a longer lease. Two properties decide the shape:
--
--   * A claim is taken **once**. Two runners racing for the same notice must not both send it, so the row is created with
--     `INSERT ... ON CONFLICT DO NOTHING` and the loser gets no row - not a row it then has to check.
--   * A crashed holder must not block the key forever. A row whose `expires_at` has passed can be taken over, and the
--     takeover is atomic in the same statement (`ON CONFLICT ... DO UPDATE ... WHERE expires_at < now()`), so two processes
--     racing to take over an expired row still leave exactly one winner.
--
-- `owner` is the holder's token: every release and extension is a compare-and-write on it, so a holder whose lease expired
-- never frees the lock the next holder took.
--
-- The clock is the database's. Two servers with drifting clocks cannot disagree about whether a lease has expired, which is
-- a class of bug a process clock invites and this table does not.
CREATE TABLE "runtime_locks" (
  "key" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "runtime_locks_pkey" PRIMARY KEY ("key")
);

-- The sweep deletes rows that have expired; without this it scans every lock in the installation.
CREATE INDEX "runtime_locks_expires_at_idx" ON "runtime_locks" ("expires_at");

-- The same role the session and rate-limit stores use: these are infrastructure keyed globally, so the grant is the scope.
-- The role is created by 20261218233000_store_role_grants, which every installation has run by this point.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "runtime_locks" TO app_session_store;
