import * as clientErrorRepository from './client-error.repository';
import { reportError } from '../../shared/error-tracking';
import { logEvent } from '../../shared/log/events';

export interface ClientErrorInput {
  message: string;
  stack?: string;
  route: string;
  reference?: string;
  user_agent?: string;
}

export interface Actor {
  id: string;
  organization_id: string;
}

/**
 * 026 (D7, FR-020, contracts/endpoints.md *Client error reports*): a reported crash is written as one structured
 * log line and forwarded to error tracking when one is configured — never persisted, never audited.
 */
export const recordClientError = (input: ClientErrorInput, actor: Actor): void => {
  logEvent('client.error', { route: input.route, error_class: 'ClientError', client_version: input.user_agent ?? 'unknown' });
  // Deliberately not `message`/`stack`: those keys collide with winston's own `info.message`/`info.stack` (the
  // `errors({ stack: true })` format prints `stack` INSTEAD of the log line's own message when both are set) —
  // `client_message`/`client_stack` keep "Client error reported" as the line's message.
  clientErrorRepository.writeClientErrorLog({
    client_message: input.message,
    client_stack: input.stack,
    route: input.route,
    client_reference: input.reference,
    user_agent: input.user_agent,
    user_id: actor.id,
    organization_id: actor.organization_id,
  });

  void reportError(new Error(input.message), {
    reference: input.reference,
    route: input.route,
    organizationId: actor.organization_id,
    userId: actor.id,
    extra: input.stack ? { stack: input.stack } : undefined,
  });
};
