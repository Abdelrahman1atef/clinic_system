-- 032 (MVP v1.27 §20 Subscription Read / Manage — Owner only): the new permission pair and its default grant on every
-- existing organisation's system Owner role (commerce_growth pattern). New organisations get it from config/permissions.ts.

-- ---- DATA STEP 1: the permission pair and the Owner grants -------------------------------------------------------
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
  (gen_random_uuid(), 'subscription', 'read'),
  (gen_random_uuid(), 'subscription', 'manage')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner', 'subscription', 'read', 'all'),
    ('owner', 'subscription', 'manage', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
