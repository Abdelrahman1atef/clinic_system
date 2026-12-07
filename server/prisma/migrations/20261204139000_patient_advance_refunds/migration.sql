CREATE TABLE "patient_advance_refunds" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL DEFAULT NULLIF(current_setting('app.organization_id', true), '')::uuid,
  "advance_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "amount" DECIMAL(13,3) NOT NULL,
  "payment_method" "PaymentMethod" NOT NULL,
  "reason" TEXT NOT NULL CHECK (btrim("reason") <> ''),
  "refunded_on" DATE NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "idempotency_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "patient_advance_refunds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "patient_advance_refunds_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "patient_advance_refunds_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advance_refunds_advance_fkey" FOREIGN KEY ("advance_id") REFERENCES "patient_advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advance_refunds_actor_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "patient_advance_refunds_org_key" ON "patient_advance_refunds"("organization_id", "idempotency_key");
CREATE INDEX "patient_advance_refunds_advance_idx" ON "patient_advance_refunds"("organization_id", "advance_id");
ALTER TABLE "patient_advance_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_advance_refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY "patient_advance_refunds_tenant" ON "patient_advance_refunds"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE FUNCTION accounting_guard_patient_advance_refund() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Patient advance refunds are immutable' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM patient_advances a WHERE a.id = NEW.advance_id AND a.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Invalid patient advance refund ownership' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_advance_refund_guard BEFORE INSERT OR UPDATE OR DELETE ON "patient_advance_refunds"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_patient_advance_refund();
