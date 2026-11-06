-- v1.63.13 (MVP §12 rule 47, §19, §20; the owner's requirement of 2026-10-24, go of 2026-11-05): the cash count - the accountant counts one cashier's cash in one branch
-- and the system compares it with the expected cash. Additive: one enum, one table with its indexes and checks, four permission pairs and the grants of existing
-- organisations. No payment, refund, invoice or credit note is touched.
-- Rollback: prisma/rollback/20261107100000_cash_counts.sql (safe only before the first count exists).
CREATE TYPE "CashCountResolution" AS ENUM ('explained', 'accepted');

CREATE TABLE "cash_counts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "branch_id" UUID NOT NULL,
    "cashier_id" UUID NOT NULL,
    "counted_by" UUID NOT NULL,
    "counted_at" TIMESTAMP(3) NOT NULL,
    "period_from" TIMESTAMP(3),
    "is_baseline" BOOLEAN NOT NULL DEFAULT false,
    "opening_amount" DECIMAL(13,3),
    "cash_received" DECIMAL(13,3),
    "cash_refunded" DECIMAL(13,3),
    "expected_amount" DECIMAL(13,3),
    "counted_amount" DECIMAL(13,3) NOT NULL,
    "handed_over_amount" DECIMAL(13,3) NOT NULL,
    "float_amount" DECIMAL(13,3) NOT NULL,
    "difference" DECIMAL(13,3),
    "note" VARCHAR(300),
    "resolution" "CashCountResolution",
    "resolved_by" UUID,
    "resolved_at" TIMESTAMP(3),
    "resolution_note" VARCHAR(300),
    "voided_at" TIMESTAMP(3),
    "voided_by" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_counts_pkey" PRIMARY KEY ("id")
);

-- §19: the list (Prisma knows this one) and two hand-written partial indexes - the latest live count of a cashier (the next opening) and the open differences.
CREATE INDEX "cash_counts_organization_id_branch_id_counted_at_idx" ON "cash_counts"("organization_id", "branch_id", "counted_at");
CREATE INDEX "cash_counts_latest_live_idx" ON "cash_counts"("organization_id", "cashier_id", "branch_id", "counted_at") WHERE "voided_at" IS NULL;
CREATE INDEX "cash_counts_open_idx" ON "cash_counts"("organization_id") WHERE "resolution" IS NULL AND "difference" <> 0 AND "voided_at" IS NULL;

ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_cashier_id_fkey" FOREIGN KEY ("cashier_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_counted_by_fkey" FOREIGN KEY ("counted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rule 47 checks. The amounts: the hand-over is between 0 and the count, and the float is what stays.
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_amounts_check" CHECK (
  "counted_amount" >= 0 AND "handed_over_amount" >= 0 AND "handed_over_amount" <= "counted_amount"
  AND "float_amount" = "counted_amount" - "handed_over_amount");
-- A baseline has no opening, received, refunded, expected or difference (all empty, never 0) and no period start; every other count has all of them.
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_baseline_check" CHECK (
  ("is_baseline" AND "period_from" IS NULL AND "opening_amount" IS NULL AND "cash_received" IS NULL AND "cash_refunded" IS NULL AND "expected_amount" IS NULL AND "difference" IS NULL)
  OR (NOT "is_baseline" AND "period_from" IS NOT NULL AND "period_from" <= "counted_at" AND "opening_amount" IS NOT NULL AND "cash_received" IS NOT NULL AND "cash_refunded" IS NOT NULL
      AND "expected_amount" IS NOT NULL AND "difference" IS NOT NULL AND "difference" = "counted_amount" - "expected_amount"));
-- A review exists whole or not at all, and only on a count with a difference.
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_resolution_check" CHECK (
  ("resolution" IS NULL AND "resolved_at" IS NULL AND "resolution_note" IS NULL)
  OR ("resolution" IS NOT NULL AND "resolved_at" IS NOT NULL AND "resolution_note" IS NOT NULL AND char_length("resolution_note") BETWEEN 3 AND 300 AND NOT "is_baseline" AND "difference" <> 0));
-- A void needs its time and reason.
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_void_check" CHECK (
  ("voided_at" IS NULL AND "void_reason" IS NULL) OR ("voided_at" IS NOT NULL AND "void_reason" IS NOT NULL AND char_length("void_reason") BETWEEN 3 AND 300));

-- Row-level security: every count belongs to one organisation.
ALTER TABLE "cash_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_counts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "cash_counts" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
-- D3 P1: the bypass group role (clinic_bypass, the migration owner) has its own policy beside the tenant one; `rls-check`, the restore and the deploy check need it.
CREATE POLICY "rls_bypass" ON "cash_counts" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();

-- ---- DATA STEP 1: the four permission pairs (new organisations get them from config/permissions.ts) -----------------------
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'cash_counts', 'read'), (gen_random_uuid(), 'cash_counts', 'record'),
       (gen_random_uuid(), 'cash_counts', 'review'), (gen_random_uuid(), 'cash_counts', 'void')
ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEP 2: every existing organisation's system roles (row-level security applies: each as its organisation) --------
--   read: Owner, Admin, Accountant all; Doctor, Assistant, Receptionist own (a) · record: Owner, Accountant · review: Owner, Admin · void: Owner.
--   Custom roles get nothing (the Owner grants in Roles).
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", g."scope"::"PermissionScope"
    FROM (VALUES
      ('owner', 'read', 'all'), ('admin', 'read', 'all'), ('accountant', 'read', 'all'),
      ('doctor', 'read', 'own'), ('assistant', 'read', 'own'), ('receptionist', 'read', 'own'),
      ('owner', 'record', 'all'), ('accountant', 'record', 'all'),
      ('owner', 'review', 'all'), ('admin', 'review', 'all'),
      ('owner', 'void', 'all')
    ) AS g ("slug", "action", "scope")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = 'cash_counts' AND p."action" = g."action"
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
