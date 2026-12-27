-- 079 (#927 follow-up): the reversal of a transfer names the branch the stock goes back to.
--
-- accounting_stock_transfer_target_check was written when 'transfer' was the only kind that moved stock between
-- branches: it requires target_branch_id IS NULL for every other kind. A reversal of a transfer does move stock back,
-- and the service writes exactly that row (branch_id = the branch holding it, target_branch_id = the branch it returns
-- to), so the insert failed on this check and the route answered 500 before it could decide whether the stock was still
-- there to send back.
--
-- A separate migration rather than an edit to 20261227150000_stock_movement_reversal, and the reason is worth keeping:
-- Postgres refuses to use a new enum value in the transaction that added it ("unsafe use of new value ... of enum type",
-- SQLSTATE 55P04). Each migration is its own transaction, so the value is usable here and was not usable there.
--
-- What the new definition permits, stated so it can be argued with: a transfer must name a different branch; a reversal
-- may name one (the branch it returns to) or none (the reversal of something that never left its branch); every other
-- kind still may not name one at all. No row that satisfied the old check is refused by the new one.
-- rollback-safe: the constraint is dropped and re-added in one pair of statements; the previous release writes no
-- 'reversal' row at all, so every row it writes satisfies both definitions.
ALTER TABLE accounting_stock_movements DROP CONSTRAINT accounting_stock_transfer_target_check;
ALTER TABLE accounting_stock_movements ADD CONSTRAINT accounting_stock_transfer_target_check CHECK (
  (movement_kind = 'transfer' AND target_branch_id IS NOT NULL AND target_branch_id <> branch_id)
  OR (movement_kind = 'reversal' AND (target_branch_id IS NULL OR target_branch_id <> branch_id))
  OR (movement_kind NOT IN ('transfer', 'reversal') AND target_branch_id IS NULL)
);
