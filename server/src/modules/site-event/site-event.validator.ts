import { body } from 'express-validator';
import { msg } from '../../shared/validation';
import { MAX_EVENTS } from './site-event.service';

/**
 * 031 (contracts/public-api.md *POST /events*): only the envelope is checked — 1 to 20 events, each an object. Unknown
 * names and property keys are dropped silently by the service, never refused, so the site never retries a batch.
 */
export const validateEvents = [
  body('events').isArray({ min: 1, max: MAX_EVENTS }).withMessage(msg('validation.invalid_value', 'events')),
  body('events.*').isObject().withMessage(msg('validation.invalid_value', 'events')),
];
