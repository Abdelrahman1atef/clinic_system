CREATE TYPE "CareFinancialRequestType" AS ENUM ('discount', 'refund', 'manual_credit', 'waiver', 'additional_cost', 'insurer_allocation', 'insurer_reversal', 'procedure_return');
CREATE TYPE "CareFinancialRequestStatus" AS ENUM ('pending', 'approved_pending_execution', 'executed', 'rejected', 'withdrawn', 'expired', 'invalidated', 'execution_failed');

CREATE TABLE "care_financial_requests" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "episode_id" UUID NOT NULL,
  "invoice_id" UUID,
  "request_type" "CareFinancialRequestType" NOT NULL,
  "status" "CareFinancialRequestStatus" NOT NULL DEFAULT 'pending',
  "payload" JSONB NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "requester_id" UUID NOT NULL,
  "requester_grants" JSONB NOT NULL,
  "requester_grant_revision" VARCHAR(128),
  "expected_episode_revision" INTEGER NOT NULL,
  "expected_record_version" INTEGER,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "decided_by_id" UUID,
  "decision_reason" VARCHAR(500),
  "decided_at" TIMESTAMP(3),
  "execution_key" VARCHAR(128),
  "execution_reference" VARCHAR(255),
  "execution_error" VARCHAR(500),
  "executed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "care_financial_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "care_financial_requests_reason_check" CHECK (length(trim("reason")) > 0),
  CONSTRAINT "care_financial_requests_payload_hash_check" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "care_financial_requests_revision_check" CHECK ("expected_episode_revision" > 0),
  CONSTRAINT "care_financial_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "care_financial_requests_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "care_episodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "care_financial_requests_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "care_financial_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "care_financial_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "care_financial_requests_organization_id_episode_id_idempotency_key_key" ON "care_financial_requests"("organization_id", "episode_id", "idempotency_key");
CREATE UNIQUE INDEX "care_financial_requests_organization_id_execution_key_key" ON "care_financial_requests"("organization_id", "execution_key");
CREATE INDEX "care_financial_requests_organization_id_branch_id_status_expires_at_idx" ON "care_financial_requests"("organization_id", "branch_id", "status", "expires_at");
CREATE INDEX "care_financial_requests_organization_id_episode_id_status_created_at_idx" ON "care_financial_requests"("organization_id", "episode_id", "status", "created_at");
CREATE INDEX "care_financial_requests_organization_id_requester_id_status_created_at_idx" ON "care_financial_requests"("organization_id", "requester_id", "status", "created_at");

CREATE FUNCTION "guard_care_financial_request_payload"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'care financial requests cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW."organization_id", NEW."branch_id", NEW."episode_id", NEW."invoice_id", NEW."request_type", NEW."payload", NEW."payload_hash", NEW."requester_id", NEW."requester_grants", NEW."requester_grant_revision", NEW."expected_episode_revision", NEW."expected_record_version", NEW."idempotency_key", NEW."reason", NEW."expires_at", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."organization_id", OLD."branch_id", OLD."episode_id", OLD."invoice_id", OLD."request_type", OLD."payload", OLD."payload_hash", OLD."requester_id", OLD."requester_grants", OLD."requester_grant_revision", OLD."expected_episode_revision", OLD."expected_record_version", OLD."idempotency_key", OLD."reason", OLD."expires_at", OLD."created_at") THEN
    RAISE EXCEPTION 'care financial request payload is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "care_financial_request_payload_immutable" BEFORE UPDATE OR DELETE ON "care_financial_requests" FOR EACH ROW EXECUTE FUNCTION "guard_care_financial_request_payload"();

ALTER TABLE "care_financial_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "care_financial_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "care_financial_requests" FOR ALL
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "care_financial_requests" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

INSERT INTO "permissions" ("id", "resource", "action")
VALUES
  (gen_random_uuid(), 'care_episodes', 'read_context'),
  (gen_random_uuid(), 'care_episodes', 'transfer'),
  (gen_random_uuid(), 'care_episodes', 'accept_transfer'),
  (gen_random_uuid(), 'care_episodes', 'handover_desk'),
  (gen_random_uuid(), 'care_episodes', 'resolve_assignment'),
  (gen_random_uuid(), 'care_episodes', 'takeover'),
  (gen_random_uuid(), 'care_episodes', 'financial_request'),
  (gen_random_uuid(), 'care_episodes', 'financial_decide')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
  ('owner', 'read_context', 'all'), ('admin', 'read_context', 'all'), ('doctor', 'read_context', 'all'), ('receptionist', 'read_context', 'all'),
  ('doctor', 'transfer', 'all'),
  ('doctor', 'accept_transfer', 'all'), ('receptionist', 'accept_transfer', 'all'),
  ('receptionist', 'handover_desk', 'all'),
  ('owner', 'resolve_assignment', 'all'), ('admin', 'resolve_assignment', 'all'),
  ('accountant', 'financial_decide', 'all')
) AS g ("slug", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = 'care_episodes' AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
