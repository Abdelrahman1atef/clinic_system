-- MVP v1.53 rollback: undoes the data step of 20261030100000_services_need_diagnosis_on (docs/operations/release-rollback.md).
-- Run as the database owner with psql (`psql -v ON_ERROR_STOP=1 -1 -f …`). Every clinic goes back to the setting off — the value
-- they all had before the migration (the setting was added on 2026-10-29, off); a clinic that turned it on since must turn it on
-- again. (tests/modules/organization-diagnosis-setting.test.ts replays both files.)
UPDATE "organizations" SET "services_need_diagnosis" = false WHERE "services_need_diagnosis" = true;
