-- T092: what a run covered, and which run it was.
--
-- `scope` is NOT NULL with a default of 'unknown' on purpose: every row that exists was written before the column did, and none of them can say what it
-- covered. 'unknown' is the honest value for those rows, and it is the same value a run gets when the shell does not say - never promoted to a wider
-- scope, because a row that claims coverage nobody measured is worse than a row that admits it does not know.
ALTER TABLE "backup_runs" ADD COLUMN "attempt_id" VARCHAR(64);
ALTER TABLE "backup_runs" ADD COLUMN "scope" VARCHAR(32) NOT NULL DEFAULT 'unknown';
