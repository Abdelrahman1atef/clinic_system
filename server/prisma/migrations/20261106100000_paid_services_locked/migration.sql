-- MVP v1.63.8 §12 rule 44, §19, §20 (paid services locked; the clinic tester's notes of 2026-11-05): additive.
-- A billed service is locked; the way out is a return request that a holder of Invoices Update approves (the credit note is issued in the same transaction). New: the table
-- `procedure_return_requests`, the nullable `credit_notes.invoice_item_id` (the line a note was made for), the permission `invoices:request_return` and its grants.
-- Rollback: prisma/rollback/20261106100000_paid_services_locked.sql (safe only before the first return request or part note).
CREATE TYPE "ProcedureReturnKind" AS ENUM ('whole', 'part');
CREATE TYPE "ProcedureReturnStatus" AS ENUM ('requested', 'approved', 'declined', 'withdrawn');

ALTER TABLE "credit_notes" ADD COLUMN "invoice_item_id" UUID;
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_item_id_fkey" FOREIGN KEY ("invoice_item_id") REFERENCES "invoice_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "credit_notes_invoice_item_id_idx" ON "credit_notes"("invoice_item_id");

CREATE TABLE "procedure_return_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "invoice_id" UUID NOT NULL,
    "invoice_item_id" UUID NOT NULL,
    "procedure_id" UUID NOT NULL,
    "kind" "ProcedureReturnKind" NOT NULL,
    "patient_amount" DECIMAL(13,3),
    "insurer_amount" DECIMAL(13,3),
    "reason" VARCHAR(500) NOT NULL,
    "status" "ProcedureReturnStatus" NOT NULL DEFAULT 'requested',
    "requested_by" UUID NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_reason" VARCHAR(500),
    "credit_note_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "procedure_return_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "procedure_return_requests_organization_id_status_created_at_idx" ON "procedure_return_requests"("organization_id", "status", "created_at");
CREATE INDEX "procedure_return_requests_procedure_id_idx" ON "procedure_return_requests"("procedure_id");
CREATE INDEX "procedure_return_requests_invoice_id_idx" ON "procedure_return_requests"("invoice_id");
-- One open request per procedure (spec §12 rule 44 (a)).
CREATE UNIQUE INDEX "procedure_return_requests_open_key" ON "procedure_return_requests"("procedure_id") WHERE "status" = 'requested';

ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_invoice_item_id_fkey" FOREIGN KEY ("invoice_item_id") REFERENCES "invoice_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written checks (the service checks the same; these keep a bad write out whatever writes it).
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_reason_check" CHECK (char_length("reason") BETWEEN 3 AND 500);
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_amounts_check" CHECK (
  ("kind" = 'whole' AND "patient_amount" IS NULL AND "insurer_amount" IS NULL)
  OR ("kind" = 'part' AND COALESCE("patient_amount", 0) >= 0 AND COALESCE("insurer_amount", 0) >= 0 AND COALESCE("patient_amount", 0) + COALESCE("insurer_amount", 0) > 0)
);
-- A request is open until it is decided; an approval names its credit note.
ALTER TABLE "procedure_return_requests" ADD CONSTRAINT "procedure_return_requests_decision_check" CHECK (
  (("status" = 'requested') = ("decided_at" IS NULL)) AND ("status" <> 'approved' OR "credit_note_id" IS NOT NULL)
);

-- Row-level security: every request belongs to one organisation (D3 P1: the bypass group role has its own policy beside the tenant one).
ALTER TABLE "procedure_return_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procedure_return_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "procedure_return_requests" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "procedure_return_requests" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

-- ---- DATA STEP 1: the `invoices:request_return` permission -------------------------------------------------------------------
-- New organisations get it, and its default grants, from config/permissions.ts.
INSERT INTO "permissions" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'invoices', 'request_return')
ON CONFLICT ("resource", "action") DO NOTHING;

-- ---- DATA STEP 2: every existing organisation's roles --------------------------------------------------------------------------
-- Row-level security applies to the migration's role too (FORCE): each organisation's roles are read and written as that organisation. The system Owner, Admin, Accountant and
-- Receptionist ask for any visit's return (all), the system Doctor for the visits they provide (a); the Assistant gets none. A custom role that holds Invoices Update or Create
-- gets it with the same scope as that grant. Idempotent.
DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", g."scope"::"PermissionScope"
    FROM (VALUES ('owner', 'all'), ('admin', 'all'), ('accountant', 'all'), ('receptionist', 'all'), ('doctor', 'own')) AS g ("slug", "scope")
    JOIN "roles" r ON r."organization_id" = org."id" AND r."is_system" = true AND r."slug" = g."slug"
    JOIN "permissions" p ON p."resource" = 'invoices' AND p."action" = 'request_return'
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;

    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT DISTINCT ON (r."id") r."id", np."id", rp."scope"
    FROM "roles" r
    JOIN "role_permissions" rp ON rp."role_id" = r."id"
    JOIN "permissions" op ON op."id" = rp."permission_id" AND op."resource" = 'invoices' AND op."action" IN ('update', 'create')
    JOIN "permissions" np ON np."resource" = 'invoices' AND np."action" = 'request_return'
    WHERE r."organization_id" = org."id" AND r."is_system" = false
    ORDER BY r."id", rp."scope"
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;

-- The parent-tenant guard (audit C1-08) covers every single-column foreign key between two clinic tables; the new table and the new column get theirs now.
SELECT public.ensure_parent_tenant_guards();
