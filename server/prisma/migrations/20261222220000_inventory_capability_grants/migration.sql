-- DATA STEP (079 WP-15 T098): inventory, procurement and equipment become capabilities with their own permission pairs, and
-- every existing organisation's Owner and Admin get them. No schema change: `server/src/config/modules.ts` is the registry
-- that turns a catalogued resource into a module, and the stock routes now accept the inventory pair or the accounting pair.
--
-- Idempotent in every part: the catalogue insert and the grants are ON CONFLICT DO NOTHING, and each plan append is guarded
-- against a key that is already there. The guard is not cosmetic: `entitlement.repository.findStamp` hashes `module_keys`, so a
-- duplicated key would change the stamp and bust every cached entitlement for the clinic on a rerun that changed nothing.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES
    (gen_random_uuid(), 'inventory', 'read'),
    (gen_random_uuid(), 'inventory', 'prepare'),
    (gen_random_uuid(), 'procurement', 'read'),
    (gen_random_uuid(), 'procurement', 'prepare'),
    (gen_random_uuid(), 'equipment', 'read'),
    (gen_random_uuid(), 'equipment', 'prepare'),
    (gen_random_uuid(), 'equipment', 'approve')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
    ('owner', 'inventory',   'read',    'all'),
    ('admin', 'inventory',   'read',    'all'),
    ('owner', 'inventory',   'prepare', 'all'),
    ('admin', 'inventory',   'prepare', 'all'),
    ('owner', 'procurement', 'read',    'all'),
    ('admin', 'procurement', 'read',    'all'),
    ('owner', 'procurement', 'prepare', 'all'),
    ('admin', 'procurement', 'prepare', 'all'),
    ('owner', 'equipment',   'read',    'all'),
    ('admin', 'equipment',   'read',    'all'),
    ('owner', 'equipment',   'prepare', 'all'),
    ('admin', 'equipment',   'prepare', 'all'),
    ('owner', 'equipment',   'approve', 'all'),
    ('admin', 'equipment',   'approve', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- Enterprise holds every module (P32); 034 and 038 added theirs the same way. What these three cost and who sells them is
-- WP-07's decision, not this step's.
UPDATE "plans" SET "module_keys" = array_append("module_keys", 'core.inventory')
WHERE "code" = 'enterprise' AND NOT ('core.inventory' = ANY("module_keys"));
UPDATE "plans" SET "module_keys" = array_append("module_keys", 'core.procurement')
WHERE "code" = 'enterprise' AND NOT ('core.procurement' = ANY("module_keys"));
UPDATE "plans" SET "module_keys" = array_append("module_keys", 'core.equipment')
WHERE "code" = 'enterprise' AND NOT ('core.equipment' = ANY("module_keys"));
