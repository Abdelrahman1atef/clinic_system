-- Rollback of 20261106200000_services_need_record (feature 064). Safe at any time: the column only gates new services; services already recorded are untouched.
ALTER TABLE "organizations" DROP COLUMN IF EXISTS "services_need_record";
