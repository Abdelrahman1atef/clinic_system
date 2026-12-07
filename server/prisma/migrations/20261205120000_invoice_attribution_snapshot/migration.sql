CREATE TYPE "InvoiceAttributionSource" AS ENUM ('care_episode', 'treatment_plan', 'appointment', 'legacy_observed', 'explicit_unattributed');

ALTER TABLE "invoices"
  ADD COLUMN "financial_provider_id" UUID,
  ADD COLUMN "financial_provider_source" "InvoiceAttributionSource",
  ADD COLUMN "financial_provider_recorded_at" TIMESTAMP(3),
  ADD CONSTRAINT "invoices_financial_provider_id_fkey"
    FOREIGN KEY ("financial_provider_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "invoices_organization_id_financial_provider_id_status_idx"
  ON "invoices"("organization_id", "financial_provider_id", "status");

CREATE FUNCTION "guard_invoice_financial_attribution"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."financial_provider_source" = 'explicit_unattributed' AND NEW."financial_provider_id" IS NOT NULL THEN
    RAISE EXCEPTION 'explicitly unattributed invoice cannot name a financial provider' USING ERRCODE = '23514';
  END IF;
  IF NEW."financial_provider_source" IS NOT NULL
     AND NEW."financial_provider_source" <> 'explicit_unattributed'
     AND NEW."financial_provider_id" IS NULL THEN
    RAISE EXCEPTION 'attributed invoice requires a financial provider' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."financial_provider_source" IS NOT NULL
     AND ROW(NEW."financial_provider_id", NEW."financial_provider_source", NEW."financial_provider_recorded_at")
         IS DISTINCT FROM
         ROW(OLD."financial_provider_id", OLD."financial_provider_source", OLD."financial_provider_recorded_at") THEN
    RAISE EXCEPTION 'invoice financial attribution is immutable once recorded' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "invoices_financial_attribution_guard"
BEFORE INSERT OR UPDATE OF "financial_provider_id", "financial_provider_source", "financial_provider_recorded_at"
ON "invoices" FOR EACH ROW EXECUTE FUNCTION "guard_invoice_financial_attribution"();
