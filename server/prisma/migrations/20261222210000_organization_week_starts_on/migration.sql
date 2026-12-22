-- Owner decision 2026-12-22 (owner, app chat): the clinic's working week starts on Saturday, not Sunday. The calendar's
-- week view shows its seven columns from this day, and a weekly report's buckets run from it. It is the clinic's setting,
-- so a clinic that works another week changes it without code (PATCH /organizations/:id).
--
-- Additive only: the column arrives with the product default (6 = Saturday). No existing row is rewritten - a clinic's
-- own value, once it chooses one, is never touched by a later migration.
ALTER TABLE "organizations" ADD COLUMN "week_starts_on" INTEGER NOT NULL DEFAULT 6;
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_week_starts_on_check" CHECK ("week_starts_on" BETWEEN 0 AND 6);
