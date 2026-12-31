-- 079 WP-07 T069-01: one row per fulfilment attempt, so a retry can say what the first one did and how far it got.
--
-- Additive: the table and its enum are new, nothing existing changes, and dropping them leaves every other row valid (the task's rollback).
CREATE TYPE "FulfilmentOutcome" AS ENUM ('pending', 'granted', 'failed');

CREATE TABLE "fulfilment_attempts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(160) NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "outcome" "FulfilmentOutcome" NOT NULL DEFAULT 'pending',
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "taken_at" TIMESTAMPTZ(6),
    "result" JSONB,
    "error" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fulfilment_attempts_pkey" PRIMARY KEY ("id")
);

-- One attempt per thing fulfilled: the key is what is being fulfilled, not which callback delivered it.
CREATE UNIQUE INDEX "fulfilment_attempts_organization_id_idempotency_key_key" ON "fulfilment_attempts"("organization_id", "idempotency_key");
CREATE INDEX "fulfilment_attempts_organization_id_outcome_idx" ON "fulfilment_attempts"("organization_id", "outcome");

ALTER TABLE "fulfilment_attempts" ADD CONSTRAINT "fulfilment_attempts_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Every org-scoped table carries the tenant policy and the bypass role, the same shape as `follow_up_fees`; the architecture test in
-- `server/tests/architecture/rls.test.ts` holds every table to it.
ALTER TABLE "fulfilment_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fulfilment_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "fulfilment_attempts" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "fulfilment_attempts" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();
