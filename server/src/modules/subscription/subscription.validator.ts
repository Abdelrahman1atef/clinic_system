import { body } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

/** 032 (contracts/clinic-api.md): a plan and a billing cycle — the only input any subscription write takes. */
export const CYCLES = ['monthly', 'yearly'] as const;

const planChoice = [
  body('plan_id').isUUID().withMessage(msg('validation.invalid_value', 'plan_id')),
  body('cycle').isIn([...CYCLES]).withMessage(msg('validation.invalid_value', 'cycle')),
];

export const validateCheckout = planChoice;
export const validateChange = planChoice;
export const validateIdParam = [uuidParam('id')];
