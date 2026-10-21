-- 034 (MVP v1.30 §25 L9–L10): the terminal status of a deleted organisation (a tombstone kept for its audit history).
-- Its own migration: an enum value cannot be used in the transaction that adds it.
-- rollback-safe: additive enum value
ALTER TYPE "OrganizationStatus" ADD VALUE 'deleted';
