-- 079 WP-16 T137-01 (#1232, G59): where an item's lot-tracking state came from - the clinic's own decision, or nothing yet.
--
-- `tracks_lots` is one boolean, so "a clinic turned this off" and "nobody has decided" are the same row. The decision this release implements needs them apart:
-- a receipt carrying both a batch number and an expiry turns tracking on by default, and that default must never overrule a person who said no. The new column
-- stores the source, not the value; the value stays in `tracks_lots`, so every existing reader is unchanged.

CREATE TYPE "LotTrackingChoice" AS ENUM ('explicit_on', 'explicit_off');

ALTER TABLE "catalog_items" ADD COLUMN "lot_tracking_choice" "LotTrackingChoice";

-- The backfill honours a decision already taken and invents none: an item whose audit trail records a lot-tracking change by a person is given that choice, and
-- every other item stays NULL, which is "no choice" and follows the default from now on. The audit log is the only evidence of a decision that exists, so it is
-- the only thing read here - a silent `false` is not evidence of anything.
--
-- `changes` carries `{ "tracks_lots": { "before": ..., "after": ... } }` for a person's change. An automatic change carries `"automatic": true` alongside it,
-- and those are skipped: a rule turning tracking on is not a clinic choosing it. No automatic change exists yet - the rule arrives with this release - and the
-- filter is here so a later backfill cannot mistake one for a decision.
WITH recorded AS (
    SELECT DISTINCT ON (a.entity_id)
           a.entity_id AS catalog_item_id,
           (a.changes -> 'tracks_lots' ->> 'after')::boolean AS chosen
    FROM "audit_logs" a
    WHERE a.entity_type = 'catalog_item'
      AND a.changes ? 'tracks_lots'
      AND NOT (a.changes ? 'automatic')
      AND a.changes -> 'tracks_lots' ->> 'after' IN ('true', 'false')
    ORDER BY a.entity_id, a.created_at DESC, a.id DESC
)
UPDATE "catalog_items" c
SET "lot_tracking_choice" = CASE WHEN r.chosen THEN 'explicit_on'::"LotTrackingChoice" ELSE 'explicit_off'::"LotTrackingChoice" END
FROM recorded r
WHERE r.catalog_item_id = c.id;

-- An explicit choice pins the effective value; "no choice" leaves it to the rule. Without this the two columns could disagree, and the disagreement would be
-- invisible: a screen reading `tracks_lots` would show one answer while the column that decides whether a receipt may overwrite it says another.
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_lot_tracking_choice_check" CHECK (
    "lot_tracking_choice" IS NULL
    OR ("lot_tracking_choice" = 'explicit_on' AND "tracks_lots")
    OR ("lot_tracking_choice" = 'explicit_off' AND NOT "tracks_lots")
);
