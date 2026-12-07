-- Additive canonical episode root. Enforcement remains dormant until the gated strict rollout.
CREATE TYPE "CareEpisodeStatus" AS ENUM ('active', 'assignment_required', 'closed');

CREATE TABLE "care_episodes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "appointment_id" UUID,
    "encounter_id" UUID,
    "responsible_receptionist_id" UUID,
    "responsible_provider_id" UUID NOT NULL,
    "booked_provider_id" UUID NOT NULL,
    "financial_provider_id" UUID,
    "financial_attribution_source" VARCHAR(40),
    "status" "CareEpisodeStatus" NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "care_episodes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "care_episodes_has_parent_check" CHECK ("appointment_id" IS NOT NULL OR "encounter_id" IS NOT NULL),
    CONSTRAINT "care_episodes_revision_check" CHECK ("revision" > 0),
    CONSTRAINT "care_episodes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episodes_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episodes_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episodes_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episodes_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "care_episodes_appointment_id_key" ON "care_episodes"("appointment_id");
CREATE UNIQUE INDEX "care_episodes_encounter_id_key" ON "care_episodes"("encounter_id");
CREATE INDEX "care_episodes_organization_id_branch_id_status_idx" ON "care_episodes"("organization_id", "branch_id", "status");
CREATE INDEX "care_episodes_organization_id_patient_id_created_at_idx" ON "care_episodes"("organization_id", "patient_id", "created_at");
CREATE INDEX "care_episodes_organization_id_responsible_provider_id_status_idx" ON "care_episodes"("organization_id", "responsible_provider_id", "status");
CREATE INDEX "care_episodes_organization_id_responsible_receptionist_id_status_idx" ON "care_episodes"("organization_id", "responsible_receptionist_id", "status");

CREATE FUNCTION "validate_care_episode_links"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_organization UUID;
  parent_branch UUID;
  parent_patient UUID;
  parent_provider UUID;
  parent_appointment UUID;
BEGIN
  IF NEW."appointment_id" IS NOT NULL THEN
    SELECT "organization_id", "branch_id", "patient_id", "provider_id"
      INTO parent_organization, parent_branch, parent_patient, parent_provider
      FROM "appointments" WHERE "id" = NEW."appointment_id";
    IF NOT FOUND OR parent_organization IS DISTINCT FROM NEW."organization_id"
       OR parent_branch IS DISTINCT FROM NEW."branch_id" OR parent_patient IS DISTINCT FROM NEW."patient_id" THEN
      RAISE EXCEPTION 'care episode appointment parent mismatch' USING ERRCODE = '23514';
    END IF;
    IF NEW."booked_provider_id" IS DISTINCT FROM parent_provider THEN
      RAISE EXCEPTION 'care episode booked provider must match appointment provider' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."encounter_id" IS NOT NULL THEN
    SELECT "organization_id", "branch_id", "patient_id", "provider_id", "appointment_id"
      INTO parent_organization, parent_branch, parent_patient, parent_provider, parent_appointment
      FROM "encounters" WHERE "id" = NEW."encounter_id";
    IF NOT FOUND OR parent_organization IS DISTINCT FROM NEW."organization_id"
       OR parent_branch IS DISTINCT FROM NEW."branch_id" OR parent_patient IS DISTINCT FROM NEW."patient_id" THEN
      RAISE EXCEPTION 'care episode encounter parent mismatch' USING ERRCODE = '23514';
    END IF;
    IF parent_appointment IS DISTINCT FROM NEW."appointment_id" THEN
      RAISE EXCEPTION 'care episode appointment and encounter links differ' USING ERRCODE = '23514';
    END IF;
    IF NEW."responsible_provider_id" IS DISTINCT FROM parent_provider AND NEW."revision" = 1 THEN
      RAISE EXCEPTION 'initial care episode provider must match encounter provider' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT "organization_id", "branch_id" INTO parent_organization, parent_branch
    FROM "patients" WHERE "id" = NEW."patient_id";
  IF NOT FOUND OR parent_organization IS DISTINCT FROM NEW."organization_id"
     OR parent_branch IS DISTINCT FROM NEW."branch_id" THEN
    RAISE EXCEPTION 'care episode patient parent mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "care_episodes_validate_links"
BEFORE INSERT OR UPDATE OF "organization_id", "branch_id", "patient_id", "appointment_id", "encounter_id", "responsible_provider_id", "booked_provider_id", "revision"
ON "care_episodes" FOR EACH ROW EXECUTE FUNCTION "validate_care_episode_links"();

ALTER TABLE "care_episodes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "care_episodes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "care_episodes" FOR ALL
USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
