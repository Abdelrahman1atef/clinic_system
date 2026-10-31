import { query } from 'express-validator';
import { msg, pagination } from '../../shared/validation';
import { daysBetween } from '../../shared/time';
import { NO_CHARGE_REASONS, VISIT_LIST_STATES } from '../invoice/invoice.constants';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateCashSummary = [optionalDateQuery('date'), optionalUuidQuery('branch_id')];
export const validateProviderIncome = [optionalUuidQuery('provider_id'), optionalDateQuery('from'), optionalDateQuery('to')];
/** v1.53 (MVP §12 rule 37): the longest collections period, both ends included — a month of the desk's slips. */
const COLLECTIONS_MAX_DAYS = 31;

const queryOf = (req: unknown) => ((req as { query?: Record<string, unknown> }).query ?? {}) as Record<string, unknown>;
const given = (value: unknown) => typeof value === 'string' && value !== '';

/**
 * 050 `GET /billing/collections` (MVP v1.48 §12 rule 37): the local day, the branch and whose collections. v1.53 (clinic feedback
 * 2026-10-30): or a period `from`–`to` (one alone is that day), at most COLLECTIONS_MAX_DAYS days, never together with `date`.
 */
export const validateCollections = [
  optionalDateQuery('date')
    .bail()
    .custom((_date: string, { req }) => !given(queryOf(req).from) && !given(queryOf(req).to))
    .withMessage(msg('validation.invalid_value', 'date')),
  optionalDateQuery('from'),
  optionalDateQuery('to')
    .bail()
    .custom((to: string, { req }) => !given(queryOf(req).from) || to >= (queryOf(req).from as string))
    .withMessage(msg('validation.date_order', 'to'))
    .bail()
    .custom((to: string, { req }) => !given(queryOf(req).from) || daysBetween(queryOf(req).from as string, to) < COLLECTIONS_MAX_DAYS)
    .withMessage(msg('billing.collections_range_too_long', 'to', { days: COLLECTIONS_MAX_DAYS })),
  optionalUuidQuery('branch_id'),
  optionalUuidQuery('received_by'),
];

/** `GET /billing/visits-to-invoice` (MVP v1.17 §12 rule 27): state, reason (no-charge list), provider, visit dates, page. */
export const validateVisitsToInvoice = [
  query('state').optional({ values: 'null' }).isIn([...VISIT_LIST_STATES]).withMessage(msg('validation.invalid_value', 'state')),
  query('reason').optional({ values: 'null' }).isIn([...NO_CHARGE_REASONS]).withMessage(msg('validation.invalid_value', 'reason')),
  optionalUuidQuery('provider_id'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  ...pagination(),
];

/** `GET /billing/to-collect` (060): a page of the desk's bills to collect. */
export const validateToCollect = [...pagination()];
