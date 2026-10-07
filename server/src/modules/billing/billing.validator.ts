import { query } from 'express-validator';
import { msg } from '../../shared/validation';

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateCashSummary = [optionalDateQuery('date'), optionalUuidQuery('branch_id')];
export const validateProviderIncome = [optionalUuidQuery('provider_id'), optionalDateQuery('from'), optionalDateQuery('to')];
