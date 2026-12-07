CREATE TYPE "CareEpisodeTransferKind" AS ENUM ('provider', 'receptionist');
CREATE TYPE "CareEpisodeTransferStatus" AS ENUM ('pending', 'accepted', 'rejected', 'withdrawn', 'expired', 'invalidated');
CREATE TYPE "CareEpisodeAssignmentMode" AS ENUM ('initial_assignment', 'provider_transfer', 'desk_handover', 'emergency_takeover', 'missing_assignment_resolution');

CREATE TABLE "care_episode_transfer_offers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "kind" "CareEpisodeTransferKind" NOT NULL,
    "status" "CareEpisodeTransferStatus" NOT NULL DEFAULT 'pending',
    "from_user_id" UUID NOT NULL,
    "target_user_id" UUID NOT NULL,
    "initiated_by_id" UUID NOT NULL,
    "expected_revision" INTEGER NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "reason_category" VARCHAR(48) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "responded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "care_episode_transfer_offers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "care_episode_transfer_offers_revision_check" CHECK ("expected_revision" > 0),
    CONSTRAINT "care_episode_transfer_offers_distinct_users_check" CHECK ("from_user_id" <> "target_user_id"),
    CONSTRAINT "care_episode_transfer_offers_reason_check" CHECK (length(trim("reason")) > 0),
    CONSTRAINT "care_episode_transfer_offers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_transfer_offers_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "care_episodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_transfer_offers_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_transfer_offers_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_transfer_offers_initiated_by_id_fkey" FOREIGN KEY ("initiated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "care_episode_transfer_offers_organization_id_episode_id_idempotency_key_key" ON "care_episode_transfer_offers"("organization_id", "episode_id", "idempotency_key");
CREATE INDEX "care_episode_transfer_offers_organization_id_target_user_id_status_expires_at_idx" ON "care_episode_transfer_offers"("organization_id", "target_user_id", "status", "expires_at");
CREATE INDEX "care_episode_transfer_offers_organization_id_episode_id_status_idx" ON "care_episode_transfer_offers"("organization_id", "episode_id", "status");

CREATE TABLE "care_episode_assignment_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "mode" "CareEpisodeAssignmentMode" NOT NULL,
    "actor_id" UUID NOT NULL,
    "receptionist_before_id" UUID,
    "receptionist_after_id" UUID,
    "provider_before_id" UUID,
    "provider_after_id" UUID,
    "responsibility_revision" INTEGER NOT NULL,
    "reason_category" VARCHAR(48),
    "reason" VARCHAR(500),
    "evidence_reference" VARCHAR(255),
    "offer_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "care_episode_assignment_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "care_episode_assignment_history_revision_check" CHECK ("responsibility_revision" > 0),
    CONSTRAINT "care_episode_assignment_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_assignment_history_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "care_episodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_assignment_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_assignment_history_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "care_episode_transfer_offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_assignment_history_receptionist_before_id_fkey" FOREIGN KEY ("receptionist_before_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_assignment_history_receptionist_after_id_fkey" FOREIGN KEY ("receptionist_after_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_assignment_history_provider_before_id_fkey" FOREIGN KEY ("provider_before_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "care_episode_assignment_history_provider_after_id_fkey" FOREIGN KEY ("provider_after_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "care_episode_assignment_history_organization_id_episode_id_responsibility_revision_key" ON "care_episode_assignment_history"("organization_id", "episode_id", "responsibility_revision");
CREATE INDEX "care_episode_assignment_history_organization_id_episode_id_created_at_idx" ON "care_episode_assignment_history"("organization_id", "episode_id", "created_at");

CREATE FUNCTION "reject_care_episode_history_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'care episode assignment history is append only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER "care_episode_assignment_history_immutable"
BEFORE UPDATE OR DELETE ON "care_episode_assignment_history"
FOR EACH ROW EXECUTE FUNCTION "reject_care_episode_history_mutation"();

CREATE FUNCTION "guard_care_episode_transfer_offer_payload"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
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
CREATE TRIGGER "care_episode_transfer_offer_payload_immutable"
BEFORE UPDATE OR DELETE ON "care_episode_transfer_offers"
FOR EACH ROW EXECUTE FUNCTION "guard_care_episode_transfer_offer_payload"();

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['care_episode_transfer_offers', 'care_episode_assignment_history'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', table_name);
  END LOOP;
END;
$$;
