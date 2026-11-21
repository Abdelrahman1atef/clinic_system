-- 065: private one-to-one staff conversations. Existing organisations and users start with chat disabled.
ALTER TABLE "organizations" ADD COLUMN "staff_chat_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "staff_chat_enabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "staff_conversations" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "participant_a_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "participant_b_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "staff_conversations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "staff_conversations_participant_order_check" CHECK ("participant_a_id" < "participant_b_id")
);
CREATE UNIQUE INDEX "staff_conversations_org_participants_key" ON "staff_conversations" ("organization_id", "participant_a_id", "participant_b_id");
CREATE INDEX "staff_conversations_org_updated_idx" ON "staff_conversations" ("organization_id", "updated_at", "id");

CREATE TABLE "staff_conversation_members" (
  "conversation_id" UUID NOT NULL REFERENCES "staff_conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "last_read_sequence" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "staff_conversation_members_pkey" PRIMARY KEY ("conversation_id", "user_id")
);
CREATE INDEX "staff_conversation_members_org_user_idx" ON "staff_conversation_members" ("organization_id", "user_id");

CREATE TABLE "staff_messages" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "conversation_id" UUID NOT NULL REFERENCES "staff_conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "sender_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "client_id" UUID NOT NULL,
  "sequence" BIGSERIAL NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "staff_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "staff_messages_body_check" CHECK (char_length(btrim("body")) BETWEEN 1 AND 2000)
);
CREATE UNIQUE INDEX "staff_messages_sequence_key" ON "staff_messages" ("sequence");
CREATE UNIQUE INDEX "staff_messages_conversation_sender_client_key" ON "staff_messages" ("conversation_id", "sender_id", "client_id");
CREATE INDEX "staff_messages_conversation_sequence_idx" ON "staff_messages" ("conversation_id", "sequence");

ALTER TABLE "staff_conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_conversations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "staff_conversations" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "staff_conversations" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "staff_conversation_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_conversation_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "staff_conversation_members" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "staff_conversation_members" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "staff_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "staff_messages" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY "rls_bypass" ON "staff_messages" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();

-- Read and send are assigned to individual members through the Owner-only settings; existing Owners get Manage.
INSERT INTO "permissions" ("id", "resource", "action") VALUES
  (gen_random_uuid(), 'staff_chat', 'read'),
  (gen_random_uuid(), 'staff_chat', 'send'),
  (gen_random_uuid(), 'staff_chat', 'manage')
ON CONFLICT ("resource", "action") DO NOTHING;

DO $$
DECLARE org RECORD;
BEGIN
  FOR org IN SELECT "id" FROM "organizations" LOOP
    PERFORM set_config('app.organization_id', org."id"::text, true);
    INSERT INTO "role_permissions" ("role_id", "permission_id", "scope")
    SELECT r."id", p."id", 'all'::"PermissionScope"
    FROM "roles" r JOIN "permissions" p ON p."resource" = 'staff_chat' AND p."action" = 'manage'
    WHERE r."organization_id" = org."id" AND r."slug" = 'owner' AND r."is_system" = true
    ON CONFLICT ("role_id", "permission_id") DO NOTHING;
  END LOOP;
  PERFORM set_config('app.organization_id', '', true);
END $$;
