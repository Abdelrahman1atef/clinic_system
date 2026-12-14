-- Append-only transfer evidence remains immutable except for the confirmed, tenant-scoped lifecycle erasure.
CREATE OR REPLACE FUNCTION "reject_care_episode_history_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD."organization_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'care episode assignment history is append only' USING ERRCODE = '55000';
END;
$$;

CREATE OR REPLACE FUNCTION "guard_care_episode_transfer_offer_payload"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD."organization_id") THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'care episode transfer offers cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW."organization_id", NEW."episode_id", NEW."kind", NEW."from_user_id", NEW."target_user_id", NEW."initiated_by_id", NEW."expected_revision", NEW."idempotency_key", NEW."reason_category", NEW."reason", NEW."expires_at", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."organization_id", OLD."episode_id", OLD."kind", OLD."from_user_id", OLD."target_user_id", OLD."initiated_by_id", OLD."expected_revision", OLD."idempotency_key", OLD."reason_category", OLD."reason", OLD."expires_at", OLD."created_at") THEN
    RAISE EXCEPTION 'care episode transfer offer payload is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
