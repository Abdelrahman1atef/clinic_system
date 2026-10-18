import { param } from 'express-validator';
import { msg } from '../../shared/validation';
import { registeredQueues } from '../../shared/queue';

export const validateQueueName = [param('name').isIn([...registeredQueues()]).withMessage(msg('validation.invalid_value', 'name'))];

/** `POST /platform/health/log-drill` (029 FR-027): no body. */
export const validateLogDrill: never[] = [];
