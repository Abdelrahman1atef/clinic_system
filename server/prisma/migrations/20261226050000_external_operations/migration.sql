-- 079 WP-21 T041 (G16, OPS-08): durable tracking of every operation the clinic hands to something outside it.
--
-- The problem this exists for is the one OPS-08 names: a timeout, a late callback or a refused request leaves the clinic not knowing whether the
-- invoice was issued, the message delivered or the payment taken. A boolean would answer "did we send it" and lose the only question that matters -
-- "might it have happened". So the state is a machine with an explicit `uncertain` member, every transition is recorded, and an operation is
-- resolved by evidence (a callback, a query, an operator's decision) rather than by a retry that assumes the first attempt failed.
--
-- One row per operation, keyed by the caller's idempotency key: the unique constraint is what makes a second attempt at the same operation a lookup
-- rather than a second side effect, which is the duplicate-prevention half T045 verifies.
CREATE TYPE "ExternalOperationKind" AS ENUM ('einvoice', 'message', 'webhook', 'payment', 'other');
CREATE TYPE "ExternalOperationState" AS ENUM ('pending', 'succeeded', 'failed', 'uncertain', 'abandoned');

CREATE TABLE "external_operations" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "kind" "ExternalOperationKind" NOT NULL,
  "idempotency_key" varchar(128) NOT NULL,
  "provider" varchar(40) NOT NULL,
  "request_digest" varchar(64),
  "state" "ExternalOperationState" NOT NULL DEFAULT 'pending',
  "attempts" integer NOT NULL DEFAULT 0,
  "external_id" varchar(160),
  "last_error" varchar(300),
  "opened_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" timestamp(3),
  CONSTRAINT "external_operations_pkey" PRIMARY KEY ("id")
);

-- One row per operation per clinic. A retry with the same key finds this row instead of creating a second side effect, which is what makes the
-- idempotency real rather than a convention the caller is trusted to follow.
CREATE UNIQUE INDEX "external_operations_organization_id_kind_idempotency_key_key"
  ON "external_operations"("organization_id", "kind", "idempotency_key");
-- The key a transition row points at: a composite foreign key needs the pair to be unique, and making it unique is what lets the child's
-- `organization_id` be constrained to its parent's instead of merely written next to it.
CREATE UNIQUE INDEX "external_operations_organization_id_id_key" ON "external_operations"("organization_id", "id");
CREATE INDEX "external_operations_organization_id_state_idx" ON "external_operations"("organization_id", "state");
CREATE INDEX "external_operations_organization_id_opened_at_idx" ON "external_operations"("organization_id", "opened_at");

ALTER TABLE "external_operations" ADD CONSTRAINT "external_operations_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The transitions, append-only: what the clinic believed about the operation, when, and on what evidence. A row per change rather than a column,
-- because the interesting question after an incident is the sequence - "we marked it uncertain at 10:04 and a callback resolved it at 10:31" - and
-- an updated_at column cannot answer it.
CREATE TABLE "external_operation_events" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "operation_id" uuid NOT NULL,
  "from_state" "ExternalOperationState",
  "to_state" "ExternalOperationState" NOT NULL,
  "reason" varchar(300),
  "evidence" varchar(160),
  "actor_id" uuid,
  "at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "external_operation_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "external_operation_events_operation_id_at_idx" ON "external_operation_events"("operation_id", "at");

ALTER TABLE "external_operation_events" ADD CONSTRAINT "external_operation_events_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Composite on purpose: a transition row cannot name a clinic other than its operation's, because there is no way to write the pair that the parent
-- does not satisfy. The single-column version left that agreement to the writer.
ALTER TABLE "external_operation_events" ADD CONSTRAINT "external_operation_events_organization_id_operation_id_fkey"
  FOREIGN KEY ("organization_id", "operation_id") REFERENCES "external_operations"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "external_operations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "external_operations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "external_operations" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "external_operations" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

ALTER TABLE "external_operation_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "external_operation_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "external_operation_events" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "external_operation_events" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();
