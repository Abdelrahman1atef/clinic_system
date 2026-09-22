-- 006 branch-rooms-hours-holidays (spec §5 Module 1, App. A typed enums, §19 timestamps)

-- Room.type / Room.status become typed enums. Existing rows are converted IN PLACE (no column drop);
-- the guards abort the migration if any row holds a value outside the spec's set.
CREATE TYPE "RoomType" AS ENUM ('exam', 'procedure', 'general');
CREATE TYPE "RoomStatus" AS ENUM ('active', 'inactive', 'maintenance');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "rooms" WHERE "type" NOT IN ('exam', 'procedure', 'general')) THEN
    RAISE EXCEPTION 'rooms.type contains values outside (exam, procedure, general) — fix the data before migrating';
  END IF;
  IF EXISTS (SELECT 1 FROM "rooms" WHERE "status" NOT IN ('active', 'inactive', 'maintenance')) THEN
    RAISE EXCEPTION 'rooms.status contains values outside (active, inactive, maintenance) — fix the data before migrating';
  END IF;
END $$;

ALTER TABLE "rooms" ALTER COLUMN "type" DROP DEFAULT;
ALTER TABLE "rooms" ALTER COLUMN "type" TYPE "RoomType" USING ("type"::text::"RoomType");
ALTER TABLE "rooms" ALTER COLUMN "type" SET DEFAULT 'general';

ALTER TABLE "rooms" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "rooms" ALTER COLUMN "status" TYPE "RoomStatus" USING ("status"::text::"RoomStatus");
ALTER TABLE "rooms" ALTER COLUMN "status" SET DEFAULT 'active';

-- Timestamps on every table (constitution VIII).
ALTER TABLE "working_hours"
  ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "holidays"
  ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Spec §5: branch code unique per organisation; one holiday row per branch and date.
CREATE UNIQUE INDEX "branches_organization_id_code_key" ON "branches"("organization_id", "code");
CREATE UNIQUE INDEX "holidays_branch_id_date_key" ON "holidays"("branch_id", "date");
CREATE INDEX "working_hours_branch_id_day_of_week_idx" ON "working_hours"("branch_id", "day_of_week");
