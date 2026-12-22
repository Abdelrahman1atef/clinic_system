-- Rolls back 20261222210000_organization_week_starts_on: the clinic's first day of the week goes, and the calendar's week
-- view and the reports' weekly buckets read Sunday weeks again, as they did before.
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_week_starts_on_check";
ALTER TABLE "organizations" DROP COLUMN IF EXISTS "week_starts_on";
