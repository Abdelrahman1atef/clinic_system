import { body, header, matchedData, query } from 'express-validator';
import type { Request } from 'express';
import { msg, uuidBody, uuidParam } from '../../shared/validation';

const text = (field: string, max: number) => body(field).isString().bail().trim().isLength({ min: 1, max })
  .withMessage(msg('validation.invalid_value', field));
const dayField = (field: string) => body(field).isString().bail().custom((value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}).withMessage(msg('validation.invalid_value', field));
const integerString = (field: string, positive: boolean) => body(field).custom((value: unknown) => {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(value)) return false;
  const amount = BigInt(value);
  return amount <= (1n << 63n) - 1n && (!positive || amount > 0n);
}).withMessage(msg('validation.invalid_value', field));

export const validateSupplier = [text('code', 64), text('name', 255), body('tax_reference').optional().isString().bail().trim().isLength({ max: 100 })];
export const supplierBody = (req: Request) => matchedData<{ code: string; name: string; tax_reference?: string }>(req, { locations: ['body'] });

export const validateStockItem = [text('sku', 100), text('name', 255), text('unit', 32)];
export const stockItemBody = (req: Request) => matchedData<{ sku: string; name: string; unit: string }>(req, { locations: ['body'] });

/** #1002: where a receipt's stock came from. `purchase` is the default so every caller written before this existed keeps its meaning. */
export const RECEIPT_SOURCES = ['purchase', 'gift_or_sample', 'return', 'transfer'] as const;
export type ReceiptSource = (typeof RECEIPT_SOURCES)[number];

export const validateStockReceipt = [
  // #1002: a sample, a gift or a return from another branch has no supplier and no invoice number, so both are optional
  // here and the three rules at the end of this chain decide the pair. `unit_cost_minor` stays required: the client sends
  // "0" for a blank price, because a missing key is a 500 at `BigInt(line.unit_cost_minor)`, not a free line.
  uuidBody('supplier_id').optional(),
  body('source').optional().isIn([...RECEIPT_SOURCES]).withMessage(msg('validation.invalid_value', 'source')),
  uuidBody('branch_id'), text('receipt_number', 100).optional(), dayField('received_on'),
  body('lines').isArray({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'lines')),
  uuidBody('lines.*.item_id'), integerString('lines.*.quantity_milli', true), integerString('lines.*.unit_cost_minor', false),
  // 079 T101-01: where the stock lands. Omitted means the branch's default location, which is what every caller did before this existed.
  uuidBody('lines.*.storage_location_id').optional(),
  // 079 T102-01: a line that arrives for inspection is received and held, not available. Optional, so every caller written before this keeps its shape.
  body('lines.*.inspection').optional().isBoolean().withMessage(msg('validation.invalid_value', 'lines.inspection')),
  body('lines.*.lot_number').optional({ nullable: true }).isString().bail().trim().isLength({ max: 100 }),
  body('lines.*.expires_on').optional().custom((value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  })
    .withMessage(msg('validation.invalid_value', 'lines.expires_on')),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
  // #1002: the pair, not the fields. Each of these is valid alone and wrong together, and the database CHECK behind them
  // only sees the first: a gift carrying a supplier would pass it. Each rule answers on its own field so the screen can
  // point at the one the operator has to change.
  // Whole-body rules rather than field chains, for a reason that is not style: the contract generator reads a field chain
  // without `.optional()` as "required" (`scripts/lib/openapi.ts`), so a second chain on `supplier_id` would quietly make
  // the now-nullable field required in `docs/api/openapi.json`, and `.optional()` would skip the rule that has to fire when
  // the field is absent. A body chain is invisible to the generator and runs either way. Each refusal names the field in
  // its message; the service repeats these three for callers that never pass through this chain.
  body().custom((_value: unknown, { req }) => (req.body?.source ?? 'purchase') !== 'purchase' || Boolean(req.body?.supplier_id))
    .withMessage(msg('accounting.receipt_supplier_required', 'supplier_id')),
  body().custom((_value: unknown, { req }) => !req.body?.supplier_id || (req.body?.source ?? 'purchase') === 'purchase')
    .withMessage(msg('accounting.receipt_supplier_not_allowed', 'supplier_id')),
  body().custom((_value: unknown, { req }) => Boolean(req.body?.supplier_id) || !String(req.body?.receipt_number ?? '').trim())
    .withMessage(msg('accounting.receipt_number_not_allowed', 'receipt_number')),
  // The other half of the same pair: a purchase keeps the requirement the field had for everyone before this change. Without
  // this rule a purchase with a supplier and no number would pass, and `receiveStock` would number it `SAMPLE-000001` - a
  // purchase in the clinic's records numbered as a sample, refused by nothing.
  body().custom((_value: unknown, { req }) => (req.body?.source ?? 'purchase') !== 'purchase'
    || String(req.body?.receipt_number ?? '').trim() !== '')
    .withMessage(msg('accounting.receipt_number_required', 'receipt_number')),
];
export const stockReceiptBody = (req: Request) => matchedData<{
  supplier_id?: string; source?: ReceiptSource; branch_id: string; receipt_number?: string; received_on: string;
  lines: Array<{ item_id: string; quantity_milli: string; unit_cost_minor: string; lot_number?: string; expires_on?: string;
    storage_location_id?: string; inspection?: boolean }>;
}>(req, { locations: ['body'] });

export const validateStockMovement = [
  uuidBody('branch_id'), uuidBody('target_branch_id').optional(), uuidBody('supplier_bill_id').optional(), uuidBody('lines.*.supplier_bill_line_id').optional(),
  // 079 T101-01: the shelf the stock leaves, and for a transfer the shelf it arrives on. Both optional; absent means the branch's default.
  uuidBody('lines.*.storage_location_id').optional(), uuidBody('lines.*.target_storage_location_id').optional(),
  body('movement_kind').isIn(['consumption', 'transfer', 'return', 'write_down', 'loss']).withMessage(msg('validation.invalid_value', 'movement_kind')),
  dayField('effective_day'), text('reason', 500), body('lines').isArray({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'lines')),
  uuidBody('lines.*.item_id'), integerString('lines.*.quantity_milli', true),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
];
export const stockMovementBody = (req: Request) => matchedData<{
  branch_id: string; target_branch_id?: string; supplier_bill_id?: string; movement_kind: 'consumption' | 'transfer' | 'return' | 'write_down' | 'loss'; effective_day: string; reason: string;
  lines: Array<{ item_id: string; quantity_milli: string; supplier_bill_line_id?: string }>;
}>(req, { locations: ['body'] });

export const validateStockMovementQuery = [
  query('branch_id').optional().isUUID().withMessage(msg('validation.invalid_value', 'branch_id')),
  query('item_id').optional().isUUID().withMessage(msg('validation.invalid_value', 'item_id')),
  query('movement_kind').optional().isIn(['consumption', 'transfer', 'return', 'write_down', 'loss'])
    .withMessage(msg('validation.invalid_value', 'movement_kind')),
  query('skip').optional().isInt({ min: 0, max: 100000 }).withMessage(msg('validation.invalid_value', 'skip')),
  query('take').optional().isInt({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'take')),
];
export const stockMovementQuery = (req: Request) => matchedData<{ branch_id?: string; item_id?: string;
  movement_kind?: 'consumption' | 'transfer' | 'return' | 'write_down' | 'loss'; skip?: string; take?: string }>(req, { locations: ['query'] });

export const validateSupplierBill = [
  uuidBody('receipt_id'), text('supplier_number', 100), dayField('invoice_day'), dayField('due_day'),
  integerString('net_minor', false), integerString('tax_minor', false),
  body('lines').isArray({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'lines')),
  uuidBody('lines.*.receipt_line_id'), integerString('lines.*.quantity_milli', true),
  integerString('lines.*.net_minor', false), integerString('lines.*.tax_minor', false),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
];
export const supplierBillBody = (req: Request) => matchedData<{
  receipt_id: string; supplier_number: string; invoice_day: string; due_day: string; net_minor: string; tax_minor: string;
  lines: Array<{ receipt_line_id: string; quantity_milli: string; net_minor: string; tax_minor: string }>;
}>(req, { locations: ['body'] });

export const validateSupplierPayment = [
  uuidParam('billId'), integerString('amount_minor', true), body('payment_method').equals('bank_transfer')
    .withMessage(msg('validation.invalid_value', 'payment_method')), dayField('paid_on'),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
];
export const supplierPaymentBody = (req: Request) => matchedData<{ amount_minor: string; payment_method: 'bank_transfer'; paid_on: string }>(req, { locations: ['body'] });

/**
 * 079: the body of a reversal. Only the reason is the operator's: the quantities and the cost come from the movement
 * being reversed, because a reversal that let the caller restate them would be a new movement wearing an old one's name.
 */
export const validateReversal = [
  uuidParam('id'), text('reason', 500),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
];

export const reversalBody = (req: Request) => matchedData<{ reason: string }>(req, { locations: ['body'] });

/**
 * 079 WP-16 T103-01: switching lot tracking for one item. The body is the flag and nothing else - what the stock already on the shelf is does not change,
 * so there is no quantity, no lot and no date here.
 */
export const validateStockItemLotTracking = [
  uuidParam('id'),
  // 079 WP-16 T137-01: three answers, not two - on, off, and "no choice, follow the default" sent as an explicit null. Omitting the field is not the same as
  // clearing the choice, so it is required and its absence is a refusal rather than a silent reset.
  body('tracks_lots').exists().bail().custom((value: unknown) => value === null || typeof value === 'boolean')
    .withMessage(msg('validation.invalid_value', 'tracks_lots')),
];
export const stockItemLotTrackingBody = (req: Request) => matchedData<{ tracks_lots: boolean | null }>(req, { locations: ['body'] });

/**
 * 079 WP-16 T103-02: an item's minimum remaining shelf life, in days. `null` clears the rule and is sent on purpose rather than omitted, so clearing is a
 * decision the caller makes and not a field that quietly did not arrive. Zero is not a rule - it would accept a batch that expires today - and the database
 * CHECK holds the column to the same boundary, so this refuses it before the write rather than after it.
 */
export const validateStockItemShelfLife = [
  uuidParam('id'),
  body('min_shelf_life_days').exists().withMessage(msg('validation.invalid_value', 'min_shelf_life_days'))
    .bail().custom((value: unknown) => value === null || (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 3650))
    .withMessage(msg('validation.invalid_value', 'min_shelf_life_days')),
];
export const stockItemShelfLifeBody = (req: Request) => matchedData<{ min_shelf_life_days: number | null }>(req, { locations: ['body'] });

/** 079 WP-16 T137-01: the trace of one lot is addressed by the lot and nothing else; everything else it answers is read from what is recorded. */
export const validateStockLotTrace = [uuidParam('id')];

/** 079 T102-01: releasing a hold names the hold and nothing else. The stock does not move, so there is no quantity and no shelf to send. */
export const validateStockHoldRelease = [uuidParam('id')];
export const validateStockHoldQuery = [
  query('branch_id').optional().isUUID().withMessage(msg('validation.invalid_value', 'branch_id')),
  // Every other list in this module pages; a year of open holds is a real answer, and returning all of it is not.
  query('skip').optional().isInt({ min: 0 }).toInt().withMessage(msg('validation.invalid_value', 'skip')),
  query('take').optional().isInt({ min: 1, max: 200 }).toInt().withMessage(msg('validation.invalid_value', 'take')),
];
export const stockHoldQuery = (req: Request) => matchedData<{ branch_id?: string; skip?: number; take?: number }>(req, { locations: ['query'] });
