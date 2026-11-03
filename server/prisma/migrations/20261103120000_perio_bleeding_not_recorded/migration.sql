-- Audit CLN-05 (finish plan D12, MVP v1.61.4): perio bleeding becomes "not recorded" until it is entered, so an exam where nobody looked at bleeding is never read as
-- "no bleeding" and never suggests "health". Column only changes nullability; the data step turns the old default `false` into "not recorded" where it cannot be told apart
-- from a recorded "no": every site of an exam in which no site anywhere has bleeding = true. An exam with at least one bleeding mark keeps its false values (the examiner
-- was recording bleeding). Rollback: prisma/rollback/20261103120000_perio_bleeding_not_recorded.sql -- rollback-safe: nulls are read back as false, nothing is lost
-- that the old column could hold.

ALTER TABLE "perio_sites" ALTER COLUMN "bleeding" DROP NOT NULL;
ALTER TABLE "perio_sites" ALTER COLUMN "bleeding" DROP DEFAULT;

UPDATE "perio_sites" s
SET "bleeding" = NULL
FROM "perio_tooth_readings" r
WHERE s."tooth_reading_id" = r."id"
  AND s."bleeding" = false
  AND NOT EXISTS (
    SELECT 1
    FROM "perio_tooth_readings" r2
    JOIN "perio_sites" s2 ON s2."tooth_reading_id" = r2."id"
    WHERE r2."perio_exam_id" = r."perio_exam_id" AND s2."bleeding" = true
  );
