-- Rollback of 20261102100000_additional_cost_approval (feature 058). Safe only before the first additional-cost request exists:
-- afterwards the table holds consent and approval records, and the procedures / planned items it created lose their link.
ALTER TABLE "planned_procedures" DROP COLUMN IF EXISTS "additional_cost_request_id";
ALTER TABLE "procedures" DROP COLUMN IF EXISTS "additional_cost_request_id";
DROP TABLE IF EXISTS "additional_cost_requests";
DROP TYPE IF EXISTS "FinancialDecision";
DROP TYPE IF EXISTS "ConsentMethod";
DROP TYPE IF EXISTS "ConsentGivenBy";
DROP TYPE IF EXISTS "ConsentOutcome";
DROP TYPE IF EXISTS "AdditionalCostStatus";
DROP TYPE IF EXISTS "AdditionalCostKind";
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "resource" = 'additional_costs');
DELETE FROM "permissions" WHERE "resource" = 'additional_costs';
