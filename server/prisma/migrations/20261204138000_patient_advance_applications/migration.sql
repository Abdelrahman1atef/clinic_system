CREATE TABLE "patient_advance_applications" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL DEFAULT NULLIF(current_setting('app.organization_id', true), '')::uuid,
  "advance_id" UUID NOT NULL,
  "invoice_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "amount" DECIMAL(13,3) NOT NULL,
  "applied_on" DATE NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "idempotency_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "patient_advance_applications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "patient_advance_applications_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "patient_advance_applications_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advance_applications_advance_fkey" FOREIGN KEY ("advance_id") REFERENCES "patient_advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advance_applications_invoice_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advance_applications_actor_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "patient_advance_applications_org_key" ON "patient_advance_applications"("organization_id", "idempotency_key");
CREATE INDEX "patient_advance_applications_advance_idx" ON "patient_advance_applications"("organization_id", "advance_id");
CREATE INDEX "patient_advance_applications_invoice_idx" ON "patient_advance_applications"("organization_id", "invoice_id");
ALTER TABLE "patient_advance_applications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_advance_applications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "patient_advance_applications_tenant" ON "patient_advance_applications"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

CREATE FUNCTION accounting_guard_patient_advance_application() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Patient advance applications are immutable' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM patient_advances a JOIN invoices i ON i.patient_id = a.patient_id AND i.organization_id = a.organization_id
    WHERE a.id = NEW.advance_id AND a.organization_id = NEW.organization_id AND i.id = NEW.invoice_id
      AND i.organization_id = NEW.organization_id AND i.status IN ('issued','partially_paid','paid','overdue')
  ) THEN RAISE EXCEPTION 'Invalid patient advance application ownership or invoice status' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_advance_application_guard BEFORE INSERT OR UPDATE OR DELETE ON "patient_advance_applications"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_patient_advance_application();
