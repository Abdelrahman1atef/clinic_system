-- Roll back the Doctor default grant in each tenant.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    DELETE FROM "role_permissions" rp
    USING "roles" r, "permissions" p
    WHERE r."id" = rp."role_id" AND r."organization_id" = org."id"
      AND r."is_system" = true AND r."slug" = 'doctor'
      AND p."id" = rp."permission_id" AND p."resource" = 'payments' AND p."action" = 'create';
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
-- @@
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261203130000_doctor_payment_collection';
