-- 050 rollback (MVP v1.48 §20; docs/operations/release-rollback.md): restores the grants before
-- 20261029110000_reception_money. Run as the database owner with psql (`psql -v ON_ERROR_STOP=1 -1 -f …` — one transaction),
-- then deploy the previous release. The system Receptionist reads every payment again (Payments Read `all`), the `income:read`
-- grants and permission are removed and the collections index is dropped. Not needed for the previous release to run (it
-- ignores `income:read` and reads `own` Payments Read as `all`); it only puts the roles back as they were. `-- @@` separates
-- statements (tests/migrations/reception-money-grants.test.ts).

DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);
    UPDATE "role_permissions" rp
    SET "scope" = 'all'::"PermissionScope"
    FROM "roles" r, "permissions" p
    WHERE r."id" = rp."role_id" AND r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = 'receptionist'
      AND p."id" = rp."permission_id" AND p."resource" = 'payments' AND p."action" = 'read' AND rp."scope" = 'own';
    DELETE FROM "role_permissions" rp
    USING "roles" r, "permissions" p
    WHERE r."id" = rp."role_id" AND r."organization_id" = org."id"
      AND p."id" = rp."permission_id" AND p."resource" = 'income' AND p."action" = 'read';
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END
$$;
-- @@
DELETE FROM "permissions" WHERE "resource" = 'income' AND "action" = 'read';
-- @@
DROP INDEX IF EXISTS "payments_organization_id_received_by_created_at_idx";
-- @@
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261029110000_reception_money';
