-- rollback-safe: this migration only adds the enum value 'manager_reassignment' (and the permission rows below it);
-- PostgreSQL cannot drop an enum value, so a rolled-back release keeps the value in the type and never writes it.
--
-- What the previous release does with a history row that already holds the value: it cannot read that row. Its Prisma
-- client converts care_episode_assignment_history.mode into the enum it knows, and a value it does not know fails that
-- conversion, so GET /care-episodes/{encounters|appointments}/:id/assignment-context - the "Visit responsibility" panel -
-- answers with an error for that visit. Nothing else reads this column as an enum: the takeover idempotency lookup selects
-- `mode::text`, the demo CLI counts rows, and the rest of the table's readers only insert. The visit itself, its clinical
-- content, its billing and the waiting list never touch the table, and the panel degrades to its own error alert rather
-- than blocking the visit.
--
-- Mitigation, and it is not reversible: the table is append-only (BEFORE UPDATE OR DELETE raises, since
-- 20261205110000_care_episode_assignment_workflow), so a row written here cannot be deleted or rewritten by hand. Do not
-- roll back past this release once a manager has used the control, unless losing that panel on exactly those visits is
-- acceptable. In the forward direction the value is written by this release's code and by no earlier one.
ALTER TYPE "CareEpisodeAssignmentMode" ADD VALUE IF NOT EXISTS 'manager_reassignment';

-- The capability itself: Owner and Admin only. The doctor keeps `transfer` (his own offer), the desk keeps
-- `handover_desk` and `resolve_assignment` keeps its single meaning (a desk seat that is missing). No role implies another's.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'care_episodes', 'reassign_provider')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", 'all'::"PermissionScope"
FROM (VALUES ('owner'), ('admin')) AS g ("slug")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = 'care_episodes' AND p."action" = 'reassign_provider'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
