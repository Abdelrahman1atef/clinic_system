-- 046 (MVP v1.44 §8 rule 28, §9 rule 25; audit 2026-10-25 CLN-03, CLN-12): additive columns only.
-- appointments.early_from_date: the day an early (or late) arrival was booked for, after it moved to the day it came.
-- encounters.reopened_at / reopened_by: the latest reopen of a completed visit (*Edited after completion*).

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "early_from_date" DATE;

-- AlterTable
ALTER TABLE "encounters" ADD COLUMN     "reopened_at" TIMESTAMP(3),
ADD COLUMN     "reopened_by" UUID;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_reopened_by_fkey" FOREIGN KEY ("reopened_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
