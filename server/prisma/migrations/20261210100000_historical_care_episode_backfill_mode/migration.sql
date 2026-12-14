-- Historical reconstruction is a system migration with source evidence, not an action by a fabricated user.
-- rollback-safe: retain the additive enum label on application rollback; existing values and rows are unchanged.
ALTER TYPE "CareEpisodeAssignmentMode" ADD VALUE 'historical_backfill';
