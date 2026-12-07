ALTER TABLE "care_episode_assignment_history"
  ADD COLUMN "idempotency_key" VARCHAR(128);

CREATE UNIQUE INDEX "care_episode_assignment_hist_org_episode_idempotency_key"
  ON "care_episode_assignment_history"("organization_id", "episode_id", "idempotency_key");
