-- Preserve original booking attribution if the appointment provider changes later.
CREATE OR REPLACE FUNCTION "validate_care_episode_links"() RETURNS trigger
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
    SELECT "organization_id", "branch_id", "patient_id"
      INTO parent_organization, parent_branch, parent_patient
      FROM "appointments" WHERE "id" = NEW."appointment_id";
    IF NOT FOUND OR parent_organization IS DISTINCT FROM NEW."organization_id"
       OR parent_branch IS DISTINCT FROM NEW."branch_id" OR parent_patient IS DISTINCT FROM NEW."patient_id" THEN
      RAISE EXCEPTION 'care episode appointment parent mismatch' USING ERRCODE = '23514';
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
