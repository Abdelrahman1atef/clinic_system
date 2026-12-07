ALTER TABLE "invoice_discount_requests"
  ADD COLUMN "care_financial_request_id" UUID;

ALTER TABLE "procedure_return_requests"
  ADD COLUMN "care_financial_request_id" UUID;

CREATE UNIQUE INDEX "invoice_discount_requests_care_financial_request_id_key"
  ON "invoice_discount_requests"("care_financial_request_id");
CREATE UNIQUE INDEX "procedure_return_requests_care_financial_request_id_key"
  ON "procedure_return_requests"("care_financial_request_id");

ALTER TABLE "invoice_discount_requests"
  ADD CONSTRAINT "invoice_discount_requests_care_financial_request_id_fkey"
  FOREIGN KEY ("care_financial_request_id") REFERENCES "care_financial_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "procedure_return_requests"
  ADD CONSTRAINT "procedure_return_requests_care_financial_request_id_fkey"
  FOREIGN KEY ("care_financial_request_id") REFERENCES "care_financial_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
