import { query } from 'express-validator';
import { msg, pagination } from '../../shared/validation';
import { NO_CHARGE_REASONS, VISIT_LIST_STATES } from '../invoice/invoice.constants';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateCashSummary = [optionalDateQuery('date'), optionalUuidQuery('branch_id')];
export const validateProviderIncome = [optionalUuidQuery('provider_id'), optionalDateQuery('from'), optionalDateQuery('to')];
/** 050 `GET /billing/collections` (MVP v1.48 §12 rule 37): the local day, the branch and whose collections. */
export const validateCollections = [optionalDateQuery('date'), optionalUuidQuery('branch_id'), optionalUuidQuery('received_by')];

/** `GET /billing/visits-to-invoice` (MVP v1.17 §12 rule 27): state, reason (no-charge list), provider, visit dates, page. */
export const validateVisitsToInvoice = [
  query('state').optional({ values: 'null' }).isIn([...VISIT_LIST_STATES]).withMessage(msg('validation.invalid_value', 'state')),
  query('reason').optional({ values: 'null' }).isIn([...NO_CHARGE_REASONS]).withMessage(msg('validation.invalid_value', 'reason')),
  optionalUuidQuery('provider_id'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  ...pagination(),
];
