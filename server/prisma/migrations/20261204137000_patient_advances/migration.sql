CREATE TABLE "patient_advances" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL DEFAULT NULLIF(current_setting('app.organization_id', true), '')::uuid,
  "branch_id" UUID NOT NULL,
  "patient_id" UUID NOT NULL,
  "receipt_number" VARCHAR(24) NOT NULL,
  "amount" DECIMAL(13,3) NOT NULL,
  "payment_method" "PaymentMethod" NOT NULL,
  "received_on" DATE NOT NULL,
  "reference_number" VARCHAR(100),
  "notes" TEXT,
  "received_by" UUID NOT NULL,
  "idempotency_key" VARCHAR(128),
  "idempotency_hash" VARCHAR(64),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "patient_advances_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "patient_advances_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "patient_advances_idempotency_pair" CHECK (("idempotency_key" IS NULL) = ("idempotency_hash" IS NULL)),
  CONSTRAINT "patient_advances_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advances_branch_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advances_patient_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advances_receiver_fkey" FOREIGN KEY ("received_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "patient_advances_org_receipt_key" ON "patient_advances"("organization_id", "receipt_number");
CREATE UNIQUE INDEX "patient_advances_org_idempotency_key" ON "patient_advances"("organization_id", "idempotency_key");
CREATE INDEX "patient_advances_patient_day_idx" ON "patient_advances"("organization_id", "patient_id", "received_on");
CREATE INDEX "patient_advances_branch_day_idx" ON "patient_advances"("organization_id", "branch_id", "received_on");
ALTER TABLE "patient_advances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_advances" FORCE ROW LEVEL SECURITY;
CREATE POLICY "patient_advances_tenant" ON "patient_advances"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

CREATE FUNCTION accounting_guard_patient_advance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Patient advance receipts are immutable' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Patient advance receipts are immutable' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM patients p WHERE p.id = NEW.patient_id AND p.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Patient advance tenant mismatch' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_advance_immutable BEFORE UPDATE OR DELETE ON "patient_advances"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_patient_advance();
CREATE TRIGGER patient_advance_tenant_guard BEFORE INSERT ON "patient_advances"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_patient_advance();
