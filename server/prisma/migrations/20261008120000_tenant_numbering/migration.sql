-- Hotfix bugfix/tenant-isolation: the patient, appointment, encounter and treatment-plan numbers are unique per
-- organisation instead of database-wide. Their counters (sequence_counters) are per organisation (spec §7 rule 1,
-- reused by §9 and §11), so under the old global UNIQUE a second organisation's first patient (P-00001), visit
-- (ENC-00001) or plan (TP-00001) collided with the first organisation's and the insert failed.
--
-- None of the four tables has an organization_id: it is denormalised here from the branch and kept by the database
-- (trigger `set_organization_from_branch`, BEFORE INSERT and BEFORE UPDATE OF branch_id / organization_id), so no
-- write path — service, seed, clinical import or test fixture — has to supply it, and a value a caller sends is
-- replaced by the branch's. It is never NULL in practice: branch_id is NOT NULL with a foreign key, and the trigger
-- copies that branch's organisation. (No CHECK / NOT NULL: either would fire before the branch foreign key and turn an
-- unknown branch id into a different error; the Prisma field stays optional, so the schema shows no drift.)
--
-- Data-preserving: every existing row is backfilled from its branch; existing numbers were unique database-wide, so
-- they are unique per organisation as well.

-- 1. The column (nullable for the backfill).
ALTER TABLE "patients" ADD COLUMN "organization_id" UUID;
ALTER TABLE "appointments" ADD COLUMN "organization_id" UUID;
ALTER TABLE "encounters" ADD COLUMN "organization_id" UUID;
ALTER TABLE "treatment_plans" ADD COLUMN "organization_id" UUID;

-- 2. Backfill from the branch.
UPDATE "patients" t SET "organization_id" = b."organization_id" FROM "branches" b WHERE b."id" = t."branch_id";
UPDATE "appointments" t SET "organization_id" = b."organization_id" FROM "branches" b WHERE b."id" = t."branch_id";
UPDATE "encounters" t SET "organization_id" = b."organization_id" FROM "branches" b WHERE b."id" = t."branch_id";
UPDATE "treatment_plans" t SET "organization_id" = b."organization_id" FROM "branches" b WHERE b."id" = t."branch_id";

-- 3. The trigger that keeps it: always the organisation of the row's branch.
CREATE OR REPLACE FUNCTION set_organization_from_branch() RETURNS trigger AS $$
BEGIN
  NEW."organization_id" := (SELECT b."organization_id" FROM "branches" b WHERE b."id" = NEW."branch_id");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER patients_organization_from_branch
  BEFORE INSERT OR UPDATE OF "branch_id", "organization_id" ON "patients"
  FOR EACH ROW EXECUTE FUNCTION set_organization_from_branch();
CREATE TRIGGER appointments_organization_from_branch
  BEFORE INSERT OR UPDATE OF "branch_id", "organization_id" ON "appointments"
  FOR EACH ROW EXECUTE FUNCTION set_organization_from_branch();
CREATE TRIGGER encounters_organization_from_branch
  BEFORE INSERT OR UPDATE OF "branch_id", "organization_id" ON "encounters"
  FOR EACH ROW EXECUTE FUNCTION set_organization_from_branch();
CREATE TRIGGER treatment_plans_organization_from_branch
  BEFORE INSERT OR UPDATE OF "branch_id", "organization_id" ON "treatment_plans"
  FOR EACH ROW EXECUTE FUNCTION set_organization_from_branch();

-- 4. Uniqueness per organisation instead of database-wide.
DROP INDEX "patients_patient_number_key";
DROP INDEX "appointments_appointment_number_key";
DROP INDEX "encounters_encounter_number_key";
DROP INDEX "treatment_plans_plan_number_key";

CREATE UNIQUE INDEX "patients_organization_id_patient_number_key" ON "patients"("organization_id", "patient_number");
CREATE UNIQUE INDEX "appointments_organization_id_appointment_number_key" ON "appointments"("organization_id", "appointment_number");
CREATE UNIQUE INDEX "encounters_organization_id_encounter_number_key" ON "encounters"("organization_id", "encounter_number");
CREATE UNIQUE INDEX "treatment_plans_organization_id_plan_number_key" ON "treatment_plans"("organization_id", "plan_number");

-- 5. Foreign keys.
ALTER TABLE "patients" ADD CONSTRAINT "patients_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 6. Appointment numbers (APT-NNNNN) come from the per-organisation `appointments` counter from now on, like the
--    other numbers, instead of the database-wide appointment_number_seq (which made every organisation's numbers one
--    shared series). Each organisation's counter starts after its highest existing number, so no number repeats inside
--    an organisation. appointment_number_seq is left in place, unused by this code, so a checkout still on the old
--    code keeps booking against a shared development database; a later migration may drop it.
INSERT INTO "sequence_counters" ("organization_id", "name", "value", "updated_at")
SELECT a."organization_id", 'appointments', MAX(CAST(SUBSTRING(a."appointment_number" FROM '([0-9]+)$') AS INTEGER)), now()
FROM "appointments" a
WHERE a."organization_id" IS NOT NULL AND a."appointment_number" ~ '[0-9]+$'
GROUP BY a."organization_id"
ON CONFLICT ("organization_id", "name") DO UPDATE
  SET "value" = GREATEST("sequence_counters"."value", EXCLUDED."value"), "updated_at" = now();
