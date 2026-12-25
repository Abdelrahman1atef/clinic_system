-- 079 WP-16 (G57, FR-058/FR-059): a unit name is a key, and two spellings of one key are one unit.
--
-- `catalog_items.base_unit` and `catalog_item_units.name` are compared exactly - by the base-unit refusal, by the conversion lookup and by the unique key
-- on (organization_id, catalog_item_id, name). Free text made that fragile: `Box` and `box` are one unit to a person and two rows to the database, and a
-- clinic that typed `Box` for an item and `box` for its unit could not convert between them. Both columns are trimmed and lower-cased here, and a CHECK
-- holds every later write to the same form, so the comparison stays exact on one canonical value and nothing folds case at read time.
--
-- `name_ar` is deliberately left as typed: it is a display label, not a key, and folding Arabic a clinic wrote is a silent rewrite of their words.
--
-- This migration removes and renames rows, so it says what it did: every row it deletes or re-spells is printed as a NOTICE with the clinic, the item, the
-- spelling and the ratio, and a closing NOTICE carries the counts. An operator reading the upgrade output sees a clinic's units change, and a support
-- question months later has an answer in the log rather than only in this file.
--
-- Re-runnable: every step is written to be. The conflict check passes when there is nothing to conflict, the deletes match nothing once done, the updates
-- carry `WHERE ... <> lower(btrim(...))`, and the two constraints are dropped-if-exists before they are added. Prisma records an applied migration and does
-- not run it twice, but a rehearsal or a hand-run script does, and this one is safe to run again.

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

-- 2. Work out every row this migration will remove, before removing any: a unit that is the base unit spelled differently is the base itself (the base is the
--    1/1 anchor and never a row of its own), and of two units that differ only in case the earliest survives, `id` breaking a tie on `created_at`.
CREATE TEMP TABLE catalog_unit_rows_to_remove ON COMMIT DROP AS
SELECT u.id, u.organization_id, u.catalog_item_id, u.name, u.numerator, u.denominator,
       'the base unit spelled differently'::text AS reason
  FROM catalog_item_units u
  JOIN catalog_items i
    ON i.organization_id = u.organization_id
   AND i.id = u.catalog_item_id
 WHERE lower(btrim(u.name)) = lower(btrim(i.base_unit));

INSERT INTO catalog_unit_rows_to_remove
SELECT u.id, u.organization_id, u.catalog_item_id, u.name, u.numerator, u.denominator, 'the same unit typed twice'
  FROM catalog_item_units u
  JOIN catalog_item_units keep
    ON keep.organization_id = u.organization_id
   AND keep.catalog_item_id = u.catalog_item_id
   AND lower(btrim(keep.name)) = lower(btrim(u.name))
   AND (keep.created_at, keep.id) < (u.created_at, u.id)
 WHERE NOT EXISTS (SELECT 1 FROM catalog_unit_rows_to_remove r WHERE r.id = u.id);

-- 3. Say what is about to go, one line per row, so the upgrade output carries it.
DO $$
DECLARE row_ns record; removed bigint;
BEGIN
  SELECT count(*) INTO removed FROM catalog_unit_rows_to_remove;
  RAISE NOTICE 'catalog_item_units: normalising unit names - % row(s) will be removed', removed;
  FOR row_ns IN SELECT * FROM catalog_unit_rows_to_remove ORDER BY organization_id, catalog_item_id, name LOOP
    RAISE NOTICE 'catalog_item_units: removing "%" (%:%) from item % in clinic % - %',
      row_ns.name, row_ns.numerator, row_ns.denominator, row_ns.catalog_item_id, row_ns.organization_id, row_ns.reason;
  END LOOP;
END $$;

DELETE FROM catalog_item_units u USING catalog_unit_rows_to_remove r WHERE u.id = r.id;

-- 4. Say what is about to be re-spelled, then re-spell it. Internal whitespace is left alone: a unit name is a key, not a search term, and collapsing it
--    would rewrite names a clinic reads back.
DO $$
DECLARE row_ns record; renamed bigint := 0;
BEGIN
  FOR row_ns IN SELECT organization_id, catalog_item_id, name, lower(btrim(name)) AS normalised FROM catalog_item_units WHERE name <> lower(btrim(name)) LOOP
    RAISE NOTICE 'catalog_item_units: renaming "%" to "%" on item % in clinic %',
      row_ns.name, row_ns.normalised, row_ns.catalog_item_id, row_ns.organization_id;
    renamed := renamed + 1;
  END LOOP;
  RAISE NOTICE 'catalog_item_units: % unit name(s) re-spelled', renamed;
  FOR row_ns IN SELECT id, base_unit, lower(btrim(base_unit)) AS normalised FROM catalog_items WHERE base_unit <> lower(btrim(base_unit)) LOOP
    RAISE NOTICE 'catalog_items: renaming base unit "%" to "%" on item %', row_ns.base_unit, row_ns.normalised, row_ns.id;
  END LOOP;
END $$;

UPDATE catalog_item_units SET name = lower(btrim(name)) WHERE name <> lower(btrim(name));
UPDATE catalog_items SET base_unit = lower(btrim(base_unit)) WHERE base_unit <> lower(btrim(base_unit));

-- 5. Hold every later write to the same form, including one that never passes through the API. Dropped-if-exists first so a re-run is safe.
ALTER TABLE "catalog_items" DROP CONSTRAINT IF EXISTS "catalog_items_base_unit_normalised_check";
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_base_unit_normalised_check"
  CHECK ("base_unit" = lower(btrim("base_unit")));
ALTER TABLE "catalog_item_units" DROP CONSTRAINT IF EXISTS "catalog_item_units_name_normalised_check";
ALTER TABLE "catalog_item_units" ADD CONSTRAINT "catalog_item_units_name_normalised_check"
  CHECK ("name" = lower(btrim("name")));
