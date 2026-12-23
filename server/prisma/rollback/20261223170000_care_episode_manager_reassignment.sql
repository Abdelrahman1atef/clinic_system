-- Rolls back 20261223170000_care_episode_manager_reassignment.
--
-- What this file undoes: the capability and its two role grants, so the reassignment endpoint answers 403 for everyone and
-- the panel stops offering the control.
--
-- What it cannot undo, and does not pretend to:
--   * the enum value 'manager_reassignment' - PostgreSQL has no DROP VALUE, so it stays in the type, unread and unwritten;
--   * any assignment-history row already written with it - that table is append-only (BEFORE UPDATE OR DELETE raises), and
--     a release without the value cannot read such a row: its "Visit responsibility" panel fails on exactly those visits.
--     The forward migration's `-- rollback-safe:` note states this in full.
DELETE FROM "role_permissions"
WHERE "permission_id" IN (
  SELECT "id" FROM "permissions" WHERE "resource" = 'care_episodes' AND "action" = 'reassign_provider'
);
DELETE FROM "permissions" WHERE "resource" = 'care_episodes' AND "action" = 'reassign_provider';
