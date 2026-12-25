-- 079 WP-16 (G57, FR-058/FR-059): a unit name is a key, and two spellings of one key are one unit.
--
-- `catalog_items.base_unit` and `catalog_item_units.name` are compared exactly - by the base-unit refusal, by the conversion lookup and by the unique key
-- on (organization_id, catalog_item_id, name). Free text made that fragile: `Box` and `box` are one unit to a person and two rows to the database, and a
-- clinic that typed `Box` for an item and `box` for its unit could not convert between them. Both columns are trimmed and lower-cased here, and a CHECK
-- holds every later write to the same form, so the comparison stays exact on one canonical value and nothing folds case at read time.
--
-- `name_ar` is deliberately left as typed: it is a display label, not a key, and folding Arabic a clinic wrote is a silent rewrite of their words.

-- 1. Refuse what a migration cannot decide. Two units of one item that differ only in case but not in ratio are two different claims about the same unit;
--    which one the clinic meant is theirs to say, so this stops and names them rather than picking one and quietly dropping the other.
DO $$
DECLARE conflicting text;
BEGIN
  SELECT string_agg(DISTINCT format('%s / item %s / "%s" %s:%s vs "%s" %s:%s', u.organization_id, u.catalog_item_id,
                                    u.name, u.numerator, u.denominator, v.name, v.numerator, v.denominator), E'\n')
    INTO conflicting
    FROM catalog_item_units u
    JOIN catalog_item_units v
      ON v.organization_id = u.organization_id
     AND v.catalog_item_id = u.catalog_item_id
     AND u.id < v.id
     AND lower(btrim(v.name)) = lower(btrim(u.name))
     AND (v.numerator, v.denominator) <> (u.numerator, u.denominator);
  IF conflicting IS NOT NULL THEN
    RAISE EXCEPTION E'catalog_item_units: units of one item differ only in case but not in ratio, so normalising would merge two different claims:\n%', conflicting;
  END IF;
END $$;

-- 2. A unit that is the base unit spelled differently is the base unit. The base is the 1/1 anchor and never a row of its own, so the row goes; step 1
--    has already proved it carries the same ratio as any sibling, and nothing references a unit row by id.
DELETE FROM catalog_item_units u
USING catalog_items i
WHERE i.organization_id = u.organization_id
  AND i.id = u.catalog_item_id
  AND lower(btrim(u.name)) = lower(btrim(i.base_unit));

-- 3. Units of one item that collide once normalised: the earliest row survives, `id` breaking a tie on `created_at`. Step 1 proved they agree on the
--    ratio, so the later row is the same fact typed twice and nothing points at it.
DELETE FROM catalog_item_units u
USING catalog_item_units keep
WHERE keep.organization_id = u.organization_id
  AND keep.catalog_item_id = u.catalog_item_id
  AND lower(btrim(keep.name)) = lower(btrim(u.name))
  AND (keep.created_at, keep.id) < (u.created_at, u.id);

-- 4. The normalised form itself. Internal whitespace is left alone: it is a key, not a search term, and collapsing it here would rewrite names a clinic
--    can read back.
UPDATE catalog_item_units SET name = lower(btrim(name)) WHERE name <> lower(btrim(name));
UPDATE catalog_items SET base_unit = lower(btrim(base_unit)) WHERE base_unit <> lower(btrim(base_unit));

-- 5. Hold every later write to the same form, including one that never passes through the API.
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_base_unit_normalised_check"
  CHECK ("base_unit" = lower(btrim("base_unit")));
ALTER TABLE "catalog_item_units" ADD CONSTRAINT "catalog_item_units_name_normalised_check"
  CHECK ("name" = lower(btrim("name")));
