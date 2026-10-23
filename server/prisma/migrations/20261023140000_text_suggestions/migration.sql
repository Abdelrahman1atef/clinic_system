-- 040 (MVP v1.36 §3 Text Suggestions Amendment S1–S10, §20): ready sentences for the long free-text fields — one table
-- under forced row-level security and the `text_suggestions` permission grants. Additive only. The starter sentences
-- are inserted by the application (S8, insert-only per clinic), never here.

-- CreateEnum
CREATE TYPE "TextSuggestionContext" AS ENUM ('chief_complaint', 'clinical_notes', 'examination_notes', 'follow_up_notes', 'procedure_notes', 'plan_notes', 'intake_note', 'appointment_notes', 'cancellation_reason', 'perio_notes', 'derm_notes', 'document_notes', 'message_text', 'billing_notes');

-- CreateEnum
CREATE TYPE "TextSuggestionLanguage" AS ENUM ('ar', 'en');

-- CreateTable
CREATE TABLE "text_suggestions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
    "user_id" UUID,
    "context" "TextSuggestionContext" NOT NULL,
    "language" "TextSuggestionLanguage" NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "seed_key" VARCHAR(80),
    "search_text" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "text_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "text_suggestions_organization_id_context_is_active_idx" ON "text_suggestions"("organization_id", "context", "is_active");

-- CreateIndex
CREATE INDEX "text_suggestions_user_id_idx" ON "text_suggestions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "text_suggestions_organization_id_seed_key_key" ON "text_suggestions"("organization_id", "seed_key");

-- AddForeignKey
ALTER TABLE "text_suggestions" ADD CONSTRAINT "text_suggestions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "text_suggestions" ADD CONSTRAINT "text_suggestions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---- 040 (MVP v1.36 §3 S9): row-level security — every suggestion belongs to one organisation ---------------------------
ALTER TABLE "text_suggestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "text_suggestions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "text_suggestions" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- ---- DATA STEP 1 (§20 v1.36): the text_suggestions permission pairs and the system roles' grants (derm pattern) --------
INSERT INTO "permissions" ("id", "resource", "action") VALUES
  (gen_random_uuid(), 'text_suggestions', 'read'),
  (gen_random_uuid(), 'text_suggestions', 'write')
ON CONFLICT ("resource", "action") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
SELECT r."id", p."id", g."scope"::"PermissionScope"
FROM (VALUES
  ('owner', 'text_suggestions', 'read', 'all'), ('owner', 'text_suggestions', 'write', 'all'),
  ('admin', 'text_suggestions', 'read', 'all'), ('admin', 'text_suggestions', 'write', 'all'),
  ('doctor', 'text_suggestions', 'read', 'all'),
  ('assistant', 'text_suggestions', 'read', 'all'),
  ('receptionist', 'text_suggestions', 'read', 'all'),
  ('accountant', 'text_suggestions', 'read', 'all')
) AS g ("slug", "resource", "action", "scope")
JOIN "roles" r ON r."is_system" = true AND r."slug" = g."slug"
JOIN "permissions" p ON p."resource" = g."resource" AND p."action" = g."action"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
