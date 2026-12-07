ALTER TABLE "insurer_adjudications" ADD COLUMN "resolves_adjudication_id" UUID;
ALTER TABLE "insurer_adjudications" ADD CONSTRAINT "insurer_adjudications_resolution_fkey"
  FOREIGN KEY ("resolves_adjudication_id") REFERENCES "insurer_adjudications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "patient_advance_reversals" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL DEFAULT NULLIF(current_setting('app.organization_id', true), '')::uuid,
  "advance_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "amount" DECIMAL(13,3) NOT NULL CHECK ("amount" > 0),
  "reason" TEXT NOT NULL CHECK (btrim("reason") <> ''),
  "reversed_on" DATE NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "idempotency_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "patient_advance_reversals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "patient_advance_reversals_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advance_reversals_advance_fkey" FOREIGN KEY ("advance_id") REFERENCES "patient_advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_advance_reversals_actor_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "patient_advance_reversals_org_key" ON "patient_advance_reversals"("organization_id", "idempotency_key");
CREATE INDEX "patient_advance_reversals_advance_idx" ON "patient_advance_reversals"("organization_id", "advance_id");
ALTER TABLE "patient_advance_reversals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "patient_advance_reversals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "patient_advance_reversals_tenant" ON "patient_advance_reversals"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

CREATE FUNCTION accounting_guard_patient_advance_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Patient advance reversals are immutable' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM patient_advances a WHERE a.id = NEW.advance_id AND a.organization_id = NEW.organization_id)
    THEN RAISE EXCEPTION 'Invalid patient advance reversal ownership' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_advance_reversal_guard BEFORE INSERT OR UPDATE OR DELETE ON "patient_advance_reversals"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_patient_advance_reversal();

CREATE FUNCTION accounting_guard_insurer_appeal_resolution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.resolves_adjudication_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM insurer_adjudications original
    WHERE original.id = NEW.resolves_adjudication_id AND original.organization_id = NEW.organization_id
      AND original.invoice_id = NEW.invoice_id AND original.decision = 'await_appeal'
  ) THEN RAISE EXCEPTION 'Invalid insurer appeal resolution link' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER insurer_appeal_resolution_guard BEFORE INSERT OR UPDATE ON "insurer_adjudications"
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_insurer_appeal_resolution();
