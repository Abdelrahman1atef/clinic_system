-- Rolls back 20261223160000_encounter_closed_empty: the marker is dropped. A visit closed with nothing recorded stays closed -
-- the columns only say why, so nothing else is lost.
ALTER TABLE "encounters" DROP COLUMN IF EXISTS "closed_empty_at";
ALTER TABLE "encounters" DROP COLUMN IF EXISTS "closed_empty_by";
ALTER TABLE "encounters" DROP COLUMN IF EXISTS "closed_empty_reason";
