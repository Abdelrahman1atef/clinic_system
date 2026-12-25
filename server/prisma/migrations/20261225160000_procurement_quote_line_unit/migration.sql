-- 079 WP-18 T108: a quote line says what unit it was quoted in.
--
-- The column is NOT NULL, because a quote line that does not name its unit is the defect this closes: a supplier quoting 500 g
-- against a request for 5 kg was recorded as 500 thousandths with nothing to say otherwise. Existing rows take the unit of the
-- request line they answer - the same rule the service applies when the caller omits it - and only then is the column made
-- NOT NULL. Nothing is converted: the entered pair is what is stored, and catalog_item_units on the item register is the only
-- conversion (WP-16, #748), which this migration deliberately does not duplicate.
-- rollback-safe: the column is new in this release and nothing in the previous release reads it; the backfill fills every row from procurement_request_lines on (organization_id, request_line_id) before SET NOT NULL, and rolling back drops the column, losing only units recorded after the deploy.

ALTER TABLE "procurement_quote_lines" ADD COLUMN "unit" varchar(24);

-- Lowercased here for the same reason the service lowercases new writes: matching will be case-insensitive at the
-- conversion, so 'Box' and 'box' are one unit, and a backfilled row must not differ from a freshly written one.
UPDATE "procurement_quote_lines" AS quote_line
SET "unit" = lower(btrim(request_line."unit"))
FROM "procurement_request_lines" AS request_line
WHERE request_line."organization_id" = quote_line."organization_id"
  AND request_line."id" = quote_line."request_line_id";

-- A quote line whose request line has gone cannot exist (that foreign key is ON DELETE RESTRICT), so no row is left without a
-- unit here; if one ever were, SET NOT NULL refuses rather than inventing one.
ALTER TABLE "procurement_quote_lines" ALTER COLUMN "unit" SET NOT NULL;
