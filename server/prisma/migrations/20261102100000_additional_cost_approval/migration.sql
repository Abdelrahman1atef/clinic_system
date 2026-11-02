-- MVP v1.58 §11, §12, §19, §20 (feature 058, additional cost approval; owner decisions 2026-10-30 #5, #8, #9): additive.
-- Rollback: prisma/rollback/20261102100000_additional_cost_approval.sql (safe only before the first request).
CREATE TYPE "AdditionalCostKind" AS ENUM ('extra_session', 'extra_procedure', 'other');
CREATE TYPE "AdditionalCostStatus" AS ENUM ('pending_patient_consent', 'pending_financial_approval', 'approved', 'rejected', 'withdrawn', 'expired');
CREATE TYPE "ConsentOutcome" AS ENUM ('agreed', 'declined');
CREATE TYPE "ConsentGivenBy" AS ENUM ('patient', 'guardian');
CREATE TYPE "ConsentMethod" AS ENUM ('in_person', 'phone', 'signed_document');
CREATE TYPE "FinancialDecision" AS ENUM ('approved', 'rejected');

CREATE TABLE "additional_cost_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "treatment_plan_id" UUID NOT NULL,
    "encounter_id" UUID,
    "kind" "AdditionalCostKind" NOT NULL,
    "service_id" UUID,
    "tooth_number" INTEGER,
    "description" VARCHAR(300),
    "clinical_reason" TEXT NOT NULL,
    "proposed_amount" DECIMAL(13,3) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "status" "AdditionalCostStatus" NOT NULL DEFAULT 'pending_patient_consent',
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "consent_outcome" "ConsentOutcome",
    "consent_given_by" "ConsentGivenBy",
    "consent_giver_name" VARCHAR(120),
    "consent_method" "ConsentMethod",
    "consent_document_id" UUID,
    "consent_recorded_by" UUID,
    "consent_recorded_at" TIMESTAMP(3),
    "financial_decision" "FinancialDecision",
    "financial_note" VARCHAR(500),
    "decided_by" UUID,
    "decided_at" TIMESTAMP(3),
    "withdrawn_by" UUID,
    "withdrawn_at" TIMESTAMP(3),
    "planned_procedure_id" UUID,
    "plan_agreement_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "additional_cost_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "additional_cost_requests_treatment_plan_id_status_idx" ON "additional_cost_requests"("treatment_plan_id", "status");
CREATE INDEX "additional_cost_requests_organization_id_status_expires_at_idx" ON "additional_cost_requests"("organization_id", "status", "expires_at");

ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_consent_recorded_by_fkey" FOREIGN KEY ("consent_recorded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_withdrawn_by_fkey" FOREIGN KEY ("withdrawn_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_consent_document_id_fkey" FOREIGN KEY ("consent_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_planned_procedure_id_fkey" FOREIGN KEY ("planned_procedure_id") REFERENCES "planned_procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_plan_agreement_id_fkey" FOREIGN KEY ("plan_agreement_id") REFERENCES "plan_agreements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written checks (the service checks the same; these keep a bad write out whatever writes it).
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_amount_check" CHECK ("proposed_amount" > 0);
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_reason_check" CHECK (char_length("clinical_reason") BETWEEN 3 AND 1000);
-- The consent record is whole or absent; a guardian is named.
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_consent_check" CHECK (
  ("consent_outcome" IS NULL) = ("consent_given_by" IS NULL)
  AND ("consent_outcome" IS NULL) = ("consent_method" IS NULL)
  AND ("consent_outcome" IS NULL) = ("consent_recorded_by" IS NULL AND "consent_recorded_at" IS NULL)
  AND ("consent_given_by" IS DISTINCT FROM 'guardian' OR "consent_giver_name" IS NOT NULL)
);
ALTER TABLE "additional_cost_requests" ADD CONSTRAINT "additional_cost_requests_decision_check" CHECK (("financial_decision" IS NULL) = ("decided_at" IS NULL));

ALTER TABLE "procedures" ADD COLUMN "additional_cost_request_id" UUID;
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_additional_cost_request_id_fkey" FOREIGN KEY ("additional_cost_request_id") REFERENCES "additional_cost_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "planned_procedures" ADD COLUMN "additional_cost_request_id" UUID;
ALTER TABLE "planned_procedures" ADD CONSTRAINT "planned_procedures_additional_cost_request_id_fkey" FOREIGN KEY ("additional_cost_request_id") REFERENCES "additional_cost_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Row-level security: every request belongs to one organisation.
ALTER TABLE "additional_cost_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "additional_cost_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "additional_cost_requests" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- ---- DATA STEP 1: the four permission pairs (new organisations get them from config/permissions.ts) -----------------------
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'additional_costs', 'request'), (gen_random_uuid(), 'additional_costs', 'record_consent'),
       (gen_random_uuid(), 'additional_costs', 'approve'), (gen_random_uuid(), 'additional_costs', 'read')
ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEP 2: every existing organisation's system roles (row-level security applies: each as its organisation) --------
--   request: Owner, Admin all; Doctor own · record_consent: Owner, Receptionist all; Doctor own · approve: Owner, Accountant ·
--   read: Owner, Admin, Doctor, Assistant, Receptionist, Accountant (all). Custom roles get nothing (the Owner grants in Roles).
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", g."scope"::"PermissionScope"
    FROM (VALUES
      ('owner', 'request', 'all'), ('admin', 'request', 'all'), ('doctor', 'request', 'own'),
      ('owner', 'record_consent', 'all'), ('receptionist', 'record_consent', 'all'), ('doctor', 'record_consent', 'own'),
      ('owner', 'approve', 'all'), ('accountant', 'approve', 'all'),
      ('owner', 'read', 'all'), ('admin', 'read', 'all'), ('doctor', 'read', 'all'), ('assistant', 'read', 'all'),
      ('receptionist', 'read', 'all'), ('accountant', 'read', 'all')
    ) AS g ("slug", "action", "scope")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = 'additional_costs' AND p."action" = g."action"
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
