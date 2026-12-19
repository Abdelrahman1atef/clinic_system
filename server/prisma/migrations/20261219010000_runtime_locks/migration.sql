-- 079 (#270): the claims and cross-process locks, in the database the clinic already has.
--
-- Two kinds of row live here, and they differ in one decision - what an expired row means:
--
--   * A **claim** is taken once and never taken over. `INSERT ... ON CONFLICT DO NOTHING`; the row's presence is the claim, and
--     the loser gets no row at all. `expires_at` is the row's **retention**, not a lease: a claim whose retention has passed
--     still refuses a second taker, because "this notice was already attempted" is what the row records and a duplicate send is
--     the failure it prevents. Only a delete ends a claim - the caller giving it back when nothing was sent, or a retention sweep.
--   * A **lock** is held by a live process and must not outlive it. A row whose `expires_at` has passed is taken over, and the
--     takeover is atomic in the same statement (`ON CONFLICT ... DO UPDATE ... WHERE expires_at < now()`), so two processes
--     racing to take over an expired key still leave exactly one winner.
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
