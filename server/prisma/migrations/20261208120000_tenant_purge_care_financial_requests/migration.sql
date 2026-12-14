-- Preserve immutable request payloads during normal use while allowing the confirmed tenant erasure job to remove a clinic's own records.
CREATE OR REPLACE FUNCTION "guard_care_financial_request_payload"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD."organization_id") THEN
    RETURN OLD;
  END IF;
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
