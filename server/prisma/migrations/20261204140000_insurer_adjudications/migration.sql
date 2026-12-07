CREATE TYPE "InsurerAdjudicationDecision" AS ENUM ('await_appeal', 'transfer_to_patient', 'credit_loss');
CREATE TABLE "insurer_adjudications" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL DEFAULT NULLIF(current_setting('app.organization_id', true), '')::uuid,
  "invoice_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "decision" "InsurerAdjudicationDecision" NOT NULL,
  "amount" DECIMAL(13,3) NOT NULL,
  "payer_reason" VARCHAR(500) NOT NULL CHECK (btrim("payer_reason") <> ''),
  "contract_reference" VARCHAR(200) NOT NULL CHECK (btrim("contract_reference") <> ''),
  "decided_on" DATE NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "idempotency_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "insurer_adjudications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "insurer_adjudications_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "insurer_adjudications_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "insurer_adjudications_invoice_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "insurer_adjudications_actor_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "insurer_adjudications_org_key" ON "insurer_adjudications"("organization_id", "idempotency_key");
CREATE INDEX "insurer_adjudications_invoice_idx" ON "insurer_adjudications"("organization_id", "invoice_id", "decided_on");
ALTER TABLE "insurer_adjudications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "insurer_adjudications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "insurer_adjudications_tenant" ON "insurer_adjudications"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE FUNCTION accounting_guard_insurer_adjudication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Insurer adjudications are immutable' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Invalid insurer adjudication invoice ownership' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER insurer_adjudication_guard BEFORE INSERT OR UPDATE OR DELETE ON "insurer_adjudications"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_insurer_adjudication();
