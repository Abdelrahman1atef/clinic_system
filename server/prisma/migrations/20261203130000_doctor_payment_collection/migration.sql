-- Owner-approved default: doctors may collect patient payments on invoices in their assigned branches.
-- This adds only Payments Create. Invoice creation, refund authority and custom roles remain unchanged.

-- New organisations receive the grant from config/permissions.ts.

-- ---- DATA STEP: every existing organisation's system Doctor role ---------------------------------------------
-- Row-level security applies to the migration role too: set the tenant for every write.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", 'all'::"PermissionScope"
    FROM "roles" r
    JOIN "permissions" p ON p."resource" = 'payments' AND p."action" = 'create'
    WHERE r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = 'doctor'
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
