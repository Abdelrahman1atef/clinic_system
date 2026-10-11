-- Additive: safe without any annotation.
ALTER TABLE "Patient" ADD COLUMN "middle_name" TEXT;
CREATE INDEX "idx_patient_middle_name" ON "Patient" ("middle_name");
