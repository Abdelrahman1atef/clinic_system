-- MVP v1.53 §5, §9 rule 26 (owner decision 2026-10-30: "no service may be added without a diagnosis first", *by default on*).
-- DATA STEP: every clinic that exists now gets *Services need a diagnosis* on, once. New clinics are created with it on by the
-- application (organization.constants NEW_CLINIC_SERVICES_NEED_DIAGNOSIS); the column default stays false for rows made
-- without those paths. The Owner may still turn it off in Administration -> Organization. No schema change.
UPDATE "organizations" SET "services_need_diagnosis" = true WHERE "services_need_diagnosis" = false;
