-- 079 WP-16 T103-02 (G59, FR-062, FR-064, INV-04): the clinic's own minimum remaining shelf life for an item, in days.
--
-- Additive and nullable, so nothing existing changes and nothing is backfilled: NULL is "no rule", which is the behaviour every item has today, and a clinic
-- opts an item in by naming a number of days. It is a rule about what may be received, not about stock already on the shelf, so no row is rewritten and the
-- rule can be set or cleared on an item that already has stock without touching a balance, a layer or a lot.
--
-- The rule is measured from the day the clinic received the line to the batch's expiry, and `receiveStock` refuses a line that cannot meet it.

ALTER TABLE "catalog_items" ADD COLUMN "min_shelf_life_days" INTEGER;

-- A rule of zero days would mean "any date, including today", which is what NULL already says, and a negative one would accept an already-expired batch.
-- The column names a minimum, so the database holds it to one.
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_min_shelf_life_days_check"
    CHECK ("min_shelf_life_days" IS NULL OR "min_shelf_life_days" > 0);
