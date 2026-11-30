ALTER TABLE "procedures" ADD COLUMN "covered_teeth" SMALLINT[] NOT NULL DEFAULT ARRAY[]::SMALLINT[];

UPDATE "procedures" AS procedure
SET "covered_teeth" = dental."covered_teeth"
FROM "tooth_procedures" AS dental
WHERE dental."procedure_id" = procedure."id"
  AND dental."organization_id" = procedure."organization_id"
  AND cardinality(dental."covered_teeth") > 0;
