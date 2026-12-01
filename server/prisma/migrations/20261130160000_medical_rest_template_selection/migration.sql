-- Country-aware owner-selected medical rest recommendation templates.
-- Existing issued documents keep their existing snapshots; new documents snapshot the chosen catalog entry.
ALTER TABLE "organizations"
  ADD COLUMN "visit_document_rest_template_id" VARCHAR(80);

ALTER TABLE "visit_documents"
  ADD COLUMN "rest_template_snapshot" JSONB;

-- Select the corresponding reviewed non-statutory template for the two initial supported countries.
UPDATE "organizations"
SET "visit_document_rest_template_id" = CASE "country"
  WHEN 'EG' THEN 'EG_MEDICAL_REST_RECOMMENDATION_V1'
  WHEN 'SA' THEN 'SA_MEDICAL_REST_RECOMMENDATION_V1'
  ELSE NULL
END;
