ALTER TABLE "visit_documents"
  ADD COLUMN "rest_start" DATE,
  ADD COLUMN "rest_end" DATE,
  ADD COLUMN "rest_letterhead" JSONB,
  DROP CONSTRAINT "visit_documents_number_check",
  DROP CONSTRAINT "visit_documents_body_check";

ALTER TABLE "visit_documents" ADD CONSTRAINT "visit_documents_kind_check" CHECK (
  ("kind" = 'medical_report' AND "number" LIKE 'MR-%'
    AND "rest_start" IS NULL AND "rest_end" IS NULL AND "rest_letterhead" IS NULL
    AND ("body_ar" IS NOT NULL OR "body_en" IS NOT NULL)
    AND ("body_ar" IS NULL OR char_length("body_ar") BETWEEN 1 AND 12000)
    AND ("body_en" IS NULL OR char_length("body_en") BETWEEN 1 AND 12000))
  OR
  ("kind" = 'medical_rest_recommendation' AND "number" LIKE 'RR-%'
    AND "rest_start" IS NOT NULL AND "rest_end" IS NOT NULL AND "rest_start" <= "rest_end"
    AND "rest_letterhead" IS NOT NULL AND jsonb_typeof("rest_letterhead") = 'object'
    AND "body_ar" IS NULL AND "body_en" IS NULL AND "patient_id_number" IS NULL)
);
