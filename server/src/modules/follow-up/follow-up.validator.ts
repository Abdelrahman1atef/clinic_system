import { query } from 'express-validator';
import { msg, pagination } from '../../shared/validation';

const flag = (name: string) => query(name).optional().isBoolean().withMessage(msg('validation.invalid_value', name)).toBoolean();

/** `GET /follow-ups` query (contracts/endpoints.md *Follow-up list*): `take` defaults to 20, at most 100. */
export const validateListFollowUps = [
  query('provider_id').optional().isUUID().withMessage(msg('validation.invalid_uuid', 'provider_id')),
  flag('not_booked'),
  flag('older'),
  ...pagination(),
];
