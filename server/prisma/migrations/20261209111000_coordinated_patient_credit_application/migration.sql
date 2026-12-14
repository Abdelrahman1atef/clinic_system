ALTER TABLE "care_financial_requests"
  ADD COLUMN "target_episode_id" UUID,
  ADD COLUMN "target_episode_revision" INTEGER,
  ADD COLUMN "target_authorized_by_id" UUID,
  ADD COLUMN "target_authorized_at" TIMESTAMP(3),
  ADD COLUMN "target_authorizer_grants" JSONB,
  ADD CONSTRAINT "care_financial_requests_target_episode_id_fkey"
    FOREIGN KEY ("target_episode_id") REFERENCES "care_episodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "care_financial_requests_target_authorized_by_id_fkey"
    FOREIGN KEY ("target_authorized_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "care_financial_requests_target_episode_check"
    CHECK (("request_type" = 'patient_credit_application' AND "invoice_id" IS NOT NULL AND "target_episode_id" IS NOT NULL AND "target_episode_revision" > 0)
        OR ("request_type" <> 'patient_credit_application' AND "target_episode_id" IS NULL AND "target_episode_revision" IS NULL
            AND "target_authorized_by_id" IS NULL AND "target_authorized_at" IS NULL AND "target_authorizer_grants" IS NULL)),
  ADD CONSTRAINT "care_financial_requests_target_authorization_check"
    CHECK (("target_authorized_by_id" IS NULL AND "target_authorized_at" IS NULL AND "target_authorizer_grants" IS NULL)
        OR ("target_authorized_by_id" IS NOT NULL AND "target_authorized_at" IS NOT NULL AND "target_authorizer_grants" IS NOT NULL));

CREATE INDEX "care_financial_requests_target_episode_status_idx"
  ON "care_financial_requests"("organization_id", "target_episode_id", "status", "created_at");

CREATE OR REPLACE FUNCTION "guard_care_financial_request_payload"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD."organization_id") THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'care financial requests cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW."organization_id", NEW."branch_id", NEW."episode_id", NEW."invoice_id", NEW."request_type", NEW."payload", NEW."payload_hash", NEW."requester_id", NEW."requester_grants", NEW."requester_grant_revision", NEW."expected_episode_revision", NEW."target_episode_id", NEW."target_episode_revision", NEW."expected_record_version", NEW."idempotency_key", NEW."reason", NEW."expires_at", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."organization_id", OLD."branch_id", OLD."episode_id", OLD."invoice_id", OLD."request_type", OLD."payload", OLD."payload_hash", OLD."requester_id", OLD."requester_grants", OLD."requester_grant_revision", OLD."expected_episode_revision", OLD."target_episode_id", OLD."target_episode_revision", OLD."expected_record_version", OLD."idempotency_key", OLD."reason", OLD."expires_at", OLD."created_at") THEN
    RAISE EXCEPTION 'care financial request payload is immutable' USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW."target_authorized_by_id", NEW."target_authorized_at", NEW."target_authorizer_grants")
     IS DISTINCT FROM ROW(OLD."target_authorized_by_id", OLD."target_authorized_at", OLD."target_authorizer_grants") THEN
    IF OLD."request_type" <> 'patient_credit_application' OR OLD."status" <> 'pending'
       OR OLD."target_authorized_by_id" IS NOT NULL OR NEW."target_authorized_by_id" IS NULL
       OR NEW."target_authorized_at" IS NULL OR NEW."target_authorizer_grants" IS NULL THEN
      RAISE EXCEPTION 'target episode authorization is immutable once recorded' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF NEW."request_type" = 'patient_credit_application' AND NEW."status" IN ('approved_pending_execution', 'executed')
     AND NEW."target_authorized_by_id" IS NULL THEN
    RAISE EXCEPTION 'patient credit application requires target episode authorization' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
