import api from './client';

/**
 * 026 (D7, FR-020, contracts/endpoints.md *Client error reports*): best-effort crash reporting — never throws,
 * never blocks the caller, and reports the same reference at most once (a re-render of the same crash, or a
 * retried request, must not flood the log with duplicates).
 */
export interface ClientErrorInput {
  message: string;
  stack?: string;
  route: string;
  reference?: string;
}

const MESSAGE_MAX = 500;
const STACK_MAX = 8000;
const ROUTE_MAX = 200;
const USER_AGENT_MAX = 300;

const reportedReferences = new Set<string>();

export const reportClientError = (input: ClientErrorInput): void => {
  if (input.reference) {
    if (reportedReferences.has(input.reference)) return;
    reportedReferences.add(input.reference);
  }
  void api
    .post('/client-errors', {
      message: input.message.slice(0, MESSAGE_MAX),
      stack: input.stack?.slice(0, STACK_MAX),
      route: input.route.slice(0, ROUTE_MAX),
      reference: input.reference,
      user_agent: typeof navigator === 'undefined' ? undefined : navigator.userAgent.slice(0, USER_AGENT_MAX),
    })
    .catch(() => undefined);
};

/** Test-only: forgets every reference already reported, so a test can assert a fresh report. */
export const resetReportedClientErrors = (): void => reportedReferences.clear();
