import { body, matchedData, query } from 'express-validator';
import type { Request } from 'express';
import { msg, uuidBody, uuidParam } from '../../shared/validation';
import type { AccountingAccountSourceKey, AccountingReminder } from '@prisma/client';
import { ACCOUNTING_ACCOUNT_SOURCE_KEYS } from './accounting.constants';
import { ACCOUNTING_REMINDERS, type BookSetup } from './book-setup.service';

const MAX_MINOR = (1n << 63n) - 1n;
const accountText = (field: string, max: number) => body(`accounts.*.${field}`)
  .isString().bail().trim().isLength({ min: 1, max }).withMessage(msg('validation.invalid_value', field));

export const validateBookSetup = [
  body('cutover_day').isString().bail().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_value', 'cutover_day')),
  body('fiscal_start_month').isInt({ min: 1, max: 12 }).withMessage(msg('validation.invalid_value', 'fiscal_start_month')).toInt(),
  body('stock_method').isIn(['fifo', 'moving_average']).withMessage(msg('validation.invalid_value', 'stock_method')),
  body('accounts').isArray({ min: 1, max: 250 }).withMessage(msg('validation.invalid_value', 'accounts')),
  accountText('code', 40),
  accountText('name_en', 160),
  accountText('name_ar', 160),
  accountText('statement_key', 80),
  body('accounts.*.type').isIn(['asset', 'liability', 'equity', 'revenue', 'expense']).withMessage(msg('validation.invalid_value', 'type')),
  body('accounts.*.source_mapping').custom((value: unknown) =>
    value === undefined || value === null || ACCOUNTING_ACCOUNT_SOURCE_KEYS.includes(value as AccountingAccountSourceKey),
  ).withMessage(msg('validation.invalid_value', 'source_mapping')),
  body('accounts.*.is_control').custom((value: unknown) => typeof value === 'boolean').withMessage(msg('validation.invalid_value', 'is_control')),
];

export function bookSetupBody(req: Request) {
  const { cutover_day, fiscal_start_month, stock_method, accounts } = matchedData<BookSetup>(req, { locations: ['body'] });
  return {
    cutover_day, fiscal_start_month, stock_method,
    accounts: accounts.map(({ code, name_en, name_ar, statement_key, type, source_mapping, is_control }) =>
      ({ code, name_en, name_ar, statement_key, type, source_mapping, is_control })),
  };
}

export const validateBookReminders = [
  body('pending_reminders').isArray({ max: ACCOUNTING_REMINDERS.length }).withMessage(msg('validation.invalid_value', 'pending_reminders')),
  body('pending_reminders.*').isIn(ACCOUNTING_REMINDERS).withMessage(msg('validation.invalid_value', 'pending_reminders')),
];

export const bookRemindersBody = (req: Request) =>
  matchedData<{ pending_reminders: AccountingReminder[] }>(req, { locations: ['body'] }).pending_reminders;

const minor = (field: string, signed = false) => body(field)
  .custom((value: unknown) => {
    if (typeof value !== 'string' || !/^-?(0|[1-9]\d{0,18})$/.test(value)) return false;
    const amount = BigInt(value);
    return amount <= MAX_MINOR && amount >= (signed ? -MAX_MINOR : 0n);
  })
  .withMessage(msg('validation.invalid_value', field));

export const validateOpening = [
  uuidBody('bookId'),
  body('lines').isArray({ max: 1000 }).withMessage(msg('validation.invalid_value', 'lines')),
  uuidBody('lines.*.accountId'),
  uuidBody('lines.*.branchId'),
  minor('lines.*.debitMinor'),
  minor('lines.*.creditMinor'),
  body('items').isArray({ max: 1000 }).withMessage(msg('validation.invalid_value', 'items')),
  uuidBody('items.*.accountId'),
  uuidBody('items.*.branchId'),
  body('items.*.sourceKind').isString().bail().trim().isLength({ min: 1, max: 80 }).withMessage(msg('validation.invalid_value', 'sourceKind')),
  body('items.*.sourceId').isString().bail().trim().isLength({ min: 1, max: 200 }).withMessage(msg('validation.invalid_value', 'sourceId')),
  minor('items.*.signedMinor', true),
];

export const validateAccountingEventId = [uuidParam('id')];
export const validateAccountingEventStatus = [
  query('status').optional().default('review').isIn(['review', 'pending']).withMessage(msg('validation.invalid_value', 'status')),
];

export const validateBankCsvPreview = [
  body('account_id').isUUID().withMessage(msg('validation.invalid_uuid', 'account_id')),
  body('statement_id').optional().isString().bail().trim().isLength({ min: 1, max: 120 })
    .withMessage(msg('validation.invalid_value', 'statement_id')),
  body('csv').isString().bail().isLength({ min: 1, max: 1_000_000 }).withMessage(msg('validation.invalid_value', 'csv')),
];

export const bankCsvPreviewBody = (req: Request) => matchedData<{ account_id: string; statement_id?: string; csv: string }>(req, { locations: ['body'] });

export const validatePlanAllocation = [
  uuidParam('planId'),
  body('reason').isString().bail().trim().isLength({ min: 3, max: 500 }).withMessage(msg('validation.invalid_value', 'reason')),
  body('lines').optional().isArray({ min: 1, max: 250 }).withMessage(msg('validation.invalid_value', 'lines')),
  body('lines.*.planned_procedure_id').isUUID().withMessage(msg('validation.invalid_uuid', 'lines.planned_procedure_id')),
  body('lines.*.amount_minor').custom((value: unknown) => typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= MAX_MINOR)
    .withMessage(msg('validation.invalid_value', 'lines.amount_minor')),
  body('allocation_method').optional().isIn(['relative_standalone', 'equal']).withMessage(msg('validation.invalid_value', 'allocation_method')),
  body('progress_percent').optional().isInt({ min: 1, max: 100 }).toInt().withMessage(msg('validation.invalid_value', 'progress_percent')),
  body().custom((value: { lines?: unknown; allocation_method?: unknown }) =>
    (Array.isArray(value.lines) && value.allocation_method === undefined) || (!Array.isArray(value.lines) && value.allocation_method !== undefined),
  ).withMessage(msg('validation.invalid_value', 'allocation_method')),
];

export const validatePlanAllocationId = [uuidParam('allocationId')];

export const validateBankStatementImport = [
  body('account_id').isUUID().withMessage(msg('validation.invalid_uuid', 'account_id')),
  body('statement_ref').isString().bail().trim().isLength({ min: 1, max: 120 }).withMessage(msg('validation.invalid_value', 'statement_ref')),
  body('csv').isString().bail().isLength({ min: 1, max: 1_000_000 }).withMessage(msg('validation.invalid_value', 'csv')),
];
export const validateBankStatementId = [uuidParam('id')];
export const validateBankStatementMatch = [
  uuidParam('id'),
  body('allocations').isArray({ min: 1, max: 100 }).withMessage(msg('validation.invalid_value', 'allocations')),
  body('allocations.*.journal_line_id').isUUID().withMessage(msg('validation.invalid_uuid', 'allocations.journal_line_id')),
  body('allocations.*.amount_minor').custom((value: unknown) => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_MINOR)
    .withMessage(msg('validation.invalid_value', 'allocations.amount_minor')),
];

interface OpeningBody {
  bookId: string;
  lines: Array<{ accountId: string; branchId: string; debitMinor: string; creditMinor: string }>;
  items: Array<{ accountId: string; branchId: string; sourceKind: string; sourceId: string; signedMinor: string }>;
}

export function openingBody(req: Request) {
  const { bookId, lines, items } = matchedData<OpeningBody>(req, { locations: ['body'] });
  return {
    bookId,
    lines: lines.map(({ accountId, branchId, debitMinor, creditMinor }) => ({
      accountId, branchId, debitMinor: BigInt(debitMinor), creditMinor: BigInt(creditMinor),
    })),
    items: items.map(({ accountId, branchId, sourceKind, sourceId, signedMinor }) => ({
      accountId, branchId, sourceKind, sourceId, signedMinor: BigInt(signedMinor),
    })),
  };
}
