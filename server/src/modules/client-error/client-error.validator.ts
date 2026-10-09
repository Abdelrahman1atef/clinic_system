import { requiredString, optionalString } from '../../shared/validation';
import { MESSAGE_MAX, STACK_MAX, ROUTE_MAX, REFERENCE_MAX, USER_AGENT_MAX } from './client-error.constants';

/** `POST /client-errors` (contracts/endpoints.md): `message` and `route` are required; the rest are optional. */
export const validateReportClientError = [
  requiredString('message', MESSAGE_MAX),
  requiredString('route', ROUTE_MAX),
  optionalString('stack', STACK_MAX),
  optionalString('reference', REFERENCE_MAX),
  optionalString('user_agent', USER_AGENT_MAX),
];
