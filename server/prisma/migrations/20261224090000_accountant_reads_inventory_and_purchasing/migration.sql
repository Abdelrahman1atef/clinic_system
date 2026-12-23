-- DATA STEP (owner ruling 2026-12-23): the accountant reads inventory and purchasing, and changes neither.
--
-- T098 (20261222220000) created the `inventory` and `procurement` pairs and gave them to the Owner and Admin only. The owner
-- then ruled that the accountant's read of both is its own grant, so this step adds exactly two rows: `inventory:read` and
-- `procurement:read`, scope `all`, on the system Accountant role. It adds nothing else and revokes nothing - `prepare` on both
-- resources stays with the Owner and Admin, which is what keeps every write path refusing the accountant.
--
-- Idempotent: ON CONFLICT DO NOTHING on (role_id, permission_id). Re-running it changes no row, so no role's grant set (and no
-- cached entitlement stamp keyed off it) moves. Custom roles are untouched: only `roles.is_system = true` and slug 'accountant'
-- is matched, and a clinic that renamed nothing keeps its own roles exactly as they were.
INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", 'all'::"PermissionScope"
FROM (VALUES
    ('inventory',   'read'),
    ('procurement', 'read')
) AS g ("resource", "action")
JOIN "roles" r ON r."is_system" = true AND r."slug" = 'accountant'
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
