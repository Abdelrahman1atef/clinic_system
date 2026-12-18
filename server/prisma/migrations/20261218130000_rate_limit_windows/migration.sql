-- The rate limiter's windows, in the database the clinic already has (079).
--
-- The contract this table has to keep is the one `shared/rate-limit.ts` has today: a **fixed** window. The expiry is set on the first hit of a window and later hits
-- cannot push it forward - that is what `EXPIRE key 60 NX` was for, and a plain `EXPIRE` on every hit would make the window slide, which quietly gives a caller a
-- fresh allowance for as long as it keeps trying. The upsert in `rate-limit.pg.ts` keeps `expires_at` unchanged on a hit inside a live window, and only replaces it
-- when the window has already expired.
--
-- Keys are chosen by the caller and are already the vocabulary of the middleware (`rl:msg:user:<id>:<minute>`, `rl:signin:<ip>`, ...), so they are the primary key
-- and there is nothing to join.
CREATE TABLE "rate_limit_windows" (
  "key" TEXT NOT NULL,
  "count" INTEGER NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "rate_limit_windows_pkey" PRIMARY KEY ("key")
);

-- A sweep deletes windows that have expired; without this it is a sequential scan of every counter in the system.
CREATE INDEX "rate_limit_windows_expires_at_idx" ON "rate_limit_windows" ("expires_at");
