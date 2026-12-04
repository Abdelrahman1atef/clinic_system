-- Doctors may create and issue invoices by default (MVP permission matrix).
-- Preserve any existing role customization: grant only where the permission is absent.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", 'all'::"PermissionScope"
    FROM "roles" r
    JOIN "permissions" p ON p."resource" = 'invoices' AND p."action" = 'create'
    WHERE r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = 'doctor'
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
