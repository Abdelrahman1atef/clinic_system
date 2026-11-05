-- Clinic tester note of 2026-11-05: a patient tagged `Vip` was not found when the list was filtered by `VIP` - `tags && ARRAY[...]` is an exact match. The
-- segments' tag condition already compares lower(btrim(tag)); the list now does the same, and stays fast on a large table: `tags_lower` holds each tag
-- lower-cased and trimmed (empty ones dropped), filled by a trigger from `tags` (so every writer - the hub, the import, the seed - is covered, and the tags the
-- clinic typed are kept exactly as typed), with a GIN index for `&&`. Additive only: no existing column is touched.
-- rollback-safe: an added nullable column, a trigger and an index; the previous release neither reads nor writes any of them.
-- Rollback: prisma/rollback/20261105100000_patient_tags_lower.sql.

ALTER TABLE "patients" ADD COLUMN "tags_lower" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE OR REPLACE FUNCTION patients_tags_lower_fill() RETURNS trigger AS $$
BEGIN
  NEW."tags_lower" := COALESCE(
    (SELECT array_agg(DISTINCT lower(btrim(t.tag))) FROM unnest(NEW."tags") AS t(tag) WHERE btrim(t.tag) <> ''),
    ARRAY[]::TEXT[]
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER patients_tags_lower_fill
  BEFORE INSERT OR UPDATE OF "tags" ON "patients"
  FOR EACH ROW EXECUTE FUNCTION patients_tags_lower_fill();

-- DATA STEP: fill the column for the patients that already have tags (the update names `tags`, so the trigger runs; a patient without tags keeps the empty default).
UPDATE "patients" SET "tags" = "tags" WHERE cardinality("tags") > 0;

CREATE INDEX "patients_tags_lower_idx" ON "patients" USING GIN ("tags_lower");
