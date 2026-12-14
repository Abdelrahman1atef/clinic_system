-- Attribute new longitudinal microbiology samples to the active encounter that authorized the write.
-- Historical rows remain unlinked rather than assigning invented visit authorship.
ALTER TABLE "microbiology_samples"
  ADD COLUMN "encounter_id" UUID;

CREATE INDEX "microbiology_samples_encounter_id_idx"
  ON "microbiology_samples"("encounter_id");

ALTER TABLE "microbiology_samples"
  ADD CONSTRAINT "microbiology_samples_encounter_id_fkey"
  FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
