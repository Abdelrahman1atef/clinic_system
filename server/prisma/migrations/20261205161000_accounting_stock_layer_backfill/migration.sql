-- Preserve existing supplier receipts and bill-price variances as opening FIFO layers.
-- Stock issues were not captured before this migration, so recorded receipt quantities
-- remain available; later movements reduce these rows transactionally.
INSERT INTO accounting_stock_layers (
  id, organization_id, book_id, item_id, branch_id, receipt_line_id, received_on,
  original_quantity_milli, original_value_minor, remaining_quantity_milli, remaining_value_minor
)
SELECT gen_random_uuid(), rl.organization_id, rl.book_id, rl.item_id, r.branch_id, rl.id, r.received_on,
  rl.quantity_milli,
  rl.value_minor + COALESCE(SUM(bl.net_minor - ((bl.quantity_milli * rl.unit_cost_minor + 500) / 1000)), 0),
  rl.quantity_milli,
  rl.value_minor + COALESCE(SUM(bl.net_minor - ((bl.quantity_milli * rl.unit_cost_minor + 500) / 1000)), 0)
FROM accounting_stock_receipt_lines AS rl
JOIN accounting_stock_receipts AS r ON (r.organization_id, r.book_id, r.id) = (rl.organization_id, rl.book_id, rl.receipt_id)
LEFT JOIN accounting_supplier_bill_lines AS bl ON (bl.organization_id, bl.book_id, bl.receipt_line_id) = (rl.organization_id, rl.book_id, rl.id)
GROUP BY rl.organization_id, rl.book_id, rl.item_id, r.branch_id, rl.id, r.received_on, rl.quantity_milli, rl.value_minor
ON CONFLICT (organization_id, book_id, receipt_line_id) DO NOTHING;
