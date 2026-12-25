-- 079 WP-18 T108: the canonical form of a line's unit, enforced by the database and not only by the helper that writes it.
--
-- `unit = lower(btrim(unit))` and a non-zero length. The three tables this covers are all this branch's: procurement_request_lines
-- and procurement_order_revision_lines are created by 20261225130000, and procurement_quote_lines gets its unit in
-- 20261225160000, which backfills every existing row as lower(btrim(request_line.unit)) before making the column NOT NULL. So no
-- row in any of them can be outside the canonical form when this runs.
--
-- This is a backstop, not a copy of the write path: SQL btrim strips spaces only, while JavaScript trim strips a wider set that
-- includes the non-breaking space. A value normalised by the service therefore always passes this CHECK, but the CHECK would
-- accept a unit with a leading non-breaking space that the service would have removed - the constraint is slightly weaker than
-- the code, and it is here so a write that bypasses the service cannot invent a third form.
ALTER TABLE "procurement_request_lines"
  ADD CONSTRAINT "procurement_request_lines_unit_canonical_check"
  CHECK ("unit" = lower(btrim("unit")) AND length("unit") > 0);

ALTER TABLE "procurement_order_revision_lines"
  ADD CONSTRAINT "procurement_order_revision_lines_unit_canonical_check"
  CHECK ("unit" = lower(btrim("unit")) AND length("unit") > 0);

ALTER TABLE "procurement_quote_lines"
  ADD CONSTRAINT "procurement_quote_lines_unit_canonical_check"
  CHECK ("unit" = lower(btrim("unit")) AND length("unit") > 0);
