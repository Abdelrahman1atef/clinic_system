-- 050 (MVP v1.48 §12 rules 22, 25, 37, §19, §20; the dentist's feedback of 2026-10-27, owner decisions 2026-10-28):
-- reception money. The Receptionist reads only the money she recorded in the work lists (Payments Read (a)), the doctors'
-- income, the insurer receivables and the insurer-payment list move behind a new pair `income:read`, and *My collections*
-- reads one person's payment and refund rows by the instant they were recorded. Additive: one index, one permission and
-- the grants of existing organisations. No new table, column or row-level-security policy.
-- The previous release ignores `income:read` and reads the Receptionist's `own` Payments Read as `all`, so a rollback
-- shows the front desk what it saw before (never a lock-out); prisma/rollback/20261029110000_reception_money.sql restores
-- the grants themselves.

-- §19 (v1.48): one person's collections of a day, by the recorded instant (§12 rule 37).
CREATE INDEX "payments_organization_id_received_by_created_at_idx" ON "payments"("organization_id", "received_by", "created_at");

-- ---- DATA STEP 1: the `income:read` permission ---------------------------------------------------------------------------
-- New organisations get it, and its default grants, from config/permissions.ts.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'income', 'read')
ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEPS 2–4: every existing organisation's roles ---------------------------------------------------------------
-- Row-level security applies to the migration's role too (FORCE): each organisation's roles are read and written as that
-- organisation.
--   2. the system Owner, Admin and Accountant read income (all), the system Doctor their own (a);
--   3. a custom role that reads invoices reads income at the matching scope (`all` → all, narrower → (a)) — nobody who
--      could open *Provider income* or *Receivables* before the upgrade loses it silently;
--   4. the system Receptionist's Payments Read becomes (a) — only while it is still `all` (a grant the Owner removed or
--      already narrowed stays as it is). Custom roles keep their Payments Read; the Owner reviews them in *Roles*.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", g."scope"::"PermissionScope"
    FROM (VALUES ('owner', 'all'), ('admin', 'all'), ('accountant', 'all'), ('doctor', 'own')) AS g ("slug", "scope")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = 'income' AND p."action" = 'read'
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", (CASE WHEN rp."scope" = 'all' THEN 'all' ELSE 'own' END)::"PermissionScope"
    FROM "roles" r
    JOIN "role_permissions" rp ON rp."role_id" = r."id"
    JOIN "permissions" ip ON ip."id" = rp."permission_id" AND ip."resource" = 'invoices' AND ip."action" = 'read'
    JOIN "permissions" p ON p."resource" = 'income' AND p."action" = 'read'
    WHERE r."organization_id" = org."id" AND r."is_system" = false
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;

    UPDATE "role_permissions" rp
    SET "scope" = 'own'::"PermissionScope"
    FROM "roles" r, "permissions" p
    WHERE r."id" = rp."role_id" AND r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = 'receptionist'
      AND p."id" = rp."permission_id" AND p."resource" = 'payments' AND p."action" = 'read' AND rp."scope" = 'all';
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
