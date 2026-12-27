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

export const validateStockReceipt = [
  uuidBody('supplier_id'), uuidBody('branch_id'), text('receipt_number', 100), dayField('received_on'),
  body('lines').isArray({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'lines')),
  uuidBody('lines.*.item_id'), integerString('lines.*.quantity_milli', true), integerString('lines.*.unit_cost_minor', false),
  // 079 T101-01: where the stock lands. Omitted means the branch's default location, which is what every caller did before this existed.
  uuidBody('lines.*.storage_location_id').optional(),
  body('lines.*.lot_number').optional({ nullable: true }).isString().bail().trim().isLength({ max: 100 }),
  body('lines.*.expires_on').optional().custom((value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  })
    .withMessage(msg('validation.invalid_value', 'lines.expires_on')),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 128 }).withMessage(msg('validation.invalid_value', 'Idempotency-Key')),
];
export const stockReceiptBody = (req: Request) => matchedData<{
  supplier_id: string; branch_id: string; receipt_number: string; received_on: string;
  lines: Array<{ item_id: string; quantity_milli: string; unit_cost_minor: string; lot_number?: string; expires_on?: string }>;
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
