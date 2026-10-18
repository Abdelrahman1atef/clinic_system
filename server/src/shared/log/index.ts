/**
 * 029 (R1): the logging helpers on top of `config/logger.ts` — the event catalogue, error fields, the request route
 * pattern, outbound-call timing, job instrumentation and the heartbeat.
 */
export { LOG_EVENTS, logEvent } from './events';
export type { LogEventName, LogEventDefinition } from './events';
export { errorFields } from './error-fields';
export type { ErrorFields } from './error-fields';
export { routeOf } from './route';
