ALTER TABLE "care_episode_transfer_offers" ADD COLUMN "evidence_reference" VARCHAR(255);

CREATE OR REPLACE FUNCTION "guard_care_episode_transfer_offer_payload"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'care episode transfer offers cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW."organization_id", NEW."episode_id", NEW."kind", NEW."from_user_id", NEW."target_user_id", NEW."initiated_by_id", NEW."expected_revision", NEW."idempotency_key", NEW."reason_category", NEW."reason", NEW."evidence_reference", NEW."expires_at", NEW."created_at")
     IS DISTINCT FROM
     ROW(OLD."organization_id", OLD."episode_id", OLD."kind", OLD."from_user_id", OLD."target_user_id", OLD."initiated_by_id", OLD."expected_revision", OLD."idempotency_key", OLD."reason_category", OLD."reason", OLD."evidence_reference", OLD."expires_at", OLD."created_at") THEN
    RAISE EXCEPTION 'care episode transfer offer payload is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
