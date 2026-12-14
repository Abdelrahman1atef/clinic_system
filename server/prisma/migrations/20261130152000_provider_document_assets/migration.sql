ALTER TABLE "visit_documents" ADD COLUMN "provider_assets_snapshot" JSONB;

CREATE TABLE "provider_document_assets" (
  "user_id" UUID PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id"),
  "signature" TEXT,
  "stamp" TEXT
);
CREATE INDEX "provider_document_assets_organization_id_idx" ON "provider_document_assets" ("organization_id");
ALTER TABLE "provider_document_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "provider_document_assets" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "provider_document_assets" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "provider_document_assets" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);
SELECT public.ensure_parent_tenant_guards();
