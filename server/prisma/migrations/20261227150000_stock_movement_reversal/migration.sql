-- 079 (#927 follow-up): a movement can be undone by a compensating movement that points at it.
--
-- The original is never edited or deleted, so the history keeps the mistake and the correction beside it. The unique
-- index is the rule "one reversal per movement", enforced where two writers cannot both pass a check.
ALTER TYPE "AccountingStockMovementKind" ADD VALUE IF NOT EXISTS 'reversal';

ALTER TABLE accounting_stock_movements ADD COLUMN reverses_movement_id uuid;

ALTER TABLE accounting_stock_movements
  ADD CONSTRAINT accounting_stock_movements_reverses_fkey
  FOREIGN KEY (organization_id, book_id, reverses_movement_id)
  REFERENCES accounting_stock_movements(organization_id, book_id, id) ON DELETE RESTRICT;

-- A plain unique index, not a partial one: Postgres treats NULLs as distinct, so the many unreversed movements do not
-- collide, and Prisma can see the constraint (a partial index is invisible to it, and the relation above needs it).
CREATE UNIQUE INDEX accounting_stock_movements_reversed_once
  ON accounting_stock_movements(organization_id, book_id, reverses_movement_id);
