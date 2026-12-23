-- 2026-12-23: a manager hands a waiting visit from one provider to another immediately, including to himself when he is
-- himself a service provider. The change gets its own assignment mode so one reason category never carries two meanings:
-- `provider_transfer` stays the doctor-to-doctor offer that its target accepted, and `manager_reassignment` records a
-- manager's direct decision, with the manager as the actor and the doctor being replaced still named as the one before.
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
