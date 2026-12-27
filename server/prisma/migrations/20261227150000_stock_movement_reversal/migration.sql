-- 079 (#927 follow-up): a movement can be undone by a compensating movement that points at it.
--
-- The original is never edited or deleted, so the history keeps the mistake and the correction beside it. The unique
-- index is the rule "one reversal per movement", enforced where two writers cannot both pass a check.
-- rollback-safe: enum value added, none removed. Only this release writes 'reversal', and it writes it as a new
-- row of its own kind; the previous release can still read every movement it wrote itself. A reversal made before a
-- rollback is one append-only row, so the way back is to delete that row (or leave it and keep the new release), not
-- to remove the value - Postgres cannot remove an enum value without rewriting the column.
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
