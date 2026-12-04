-- Keep existing Owner and Admin access when they already hold Services Write.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'billing_settings', 'write')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", billing."id", 'all'::"PermissionScope"
FROM "roles" r
JOIN "role_permissions" rp ON rp."role_id" = r."id"
JOIN "permissions" service ON service."id" = rp."permission_id"
JOIN "permissions" billing ON billing."resource" = 'billing_settings' AND billing."action" = 'write'
WHERE r."is_system" = true AND r."slug" IN ('owner', 'admin')
  AND service."resource" = 'services' AND service."action" = 'write'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
