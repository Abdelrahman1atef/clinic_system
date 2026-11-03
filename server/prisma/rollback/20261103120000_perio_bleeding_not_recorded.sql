-- Rollback of 20261103120000_perio_bleeding_not_recorded (audit CLN-05, D12). "Not recorded" reads back as "no bleeding", the old meaning of the default.
UPDATE "perio_sites" SET "bleeding" = false WHERE "bleeding" IS NULL;
ALTER TABLE "perio_sites" ALTER COLUMN "bleeding" SET DEFAULT false;
ALTER TABLE "perio_sites" ALTER COLUMN "bleeding" SET NOT NULL;
