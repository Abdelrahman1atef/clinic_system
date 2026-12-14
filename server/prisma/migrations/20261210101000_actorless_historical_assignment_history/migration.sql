ALTER TABLE "care_episode_assignment_history"
  ALTER COLUMN "actor_id" DROP NOT NULL;

ALTER TABLE "care_episode_assignment_history"
  ADD CONSTRAINT "care_episode_assignment_history_actor_mode_check"
  CHECK (
    ("mode" = 'historical_backfill' AND "actor_id" IS NULL AND "evidence_reference" IS NOT NULL)
    OR ("mode" <> 'historical_backfill' AND "actor_id" IS NOT NULL)
  );
