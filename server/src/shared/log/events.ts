import { logger } from '../../config/logger';
import { isProduction, isTest, LogLevel } from '../../config/env';

/**
 * 029 (R7, FR-005, contracts/events.md): the published event catalogue. A business or security event is written with
 * `logEvent(name, fields)` — the line carries `event: <name>`, the catalogue's level unless the call raises or lowers
 * it, and the catalogue's description as its message (so a message is never interpolated). Alert rules and saved
 * searches match on these names, so a name never changes once released; `tests/architecture/logging.test.ts` fails
 * when a name used in code is missing here or a name here is never used, and the runbook's event table is checked
 * against this list.
 *
 * Common fields (`reference`, `user_id`, `organization_id`, `operator_id`, `support_session`) come from the request
 * context and are never listed. `errors: true` = the call spreads `errorFields(err)` (error_class, error_code?,
 * error_message, stack).
 */
export interface LogEventDefinition {
  level: LogLevel;
  /** Field names every call must pass (a value may be null when unknown). */
  fields: readonly string[];
  description: string;
  /** The alert rule that counts this event (contracts/alerts.md), if any. */
  alert?: string;
  /** The call carries error fields. */
  errors?: boolean;
  /** Heartbeat and drill lines — excluded from every alert and dashboard figure but the heartbeat rule. */
  synthetic?: boolean;
}

export const LOG_EVENTS = {
  'http.request': { level: 'info', fields: ['method', 'route', 'status', 'ms', 'bytes', 'ip'], description: 'Request handled', alert: 'obs-5xx-ratio' },
  'http.error': { level: 'error', fields: ['method', 'route', 'status'], errors: true, description: 'Unhandled request error', alert: 'obs-error-spike' },
  'process.crashed': { level: 'error', fields: [], errors: true, description: 'Uncaught exception, the process stops', alert: 'obs-process-crash' },
  'process.unhandled_rejection': { level: 'error', fields: [], errors: true, description: 'Unhandled promise rejection', alert: 'obs-error-spike' },
  // T039-01 (079 WP-05, §19.5 step 12): a recovered installation was activated - the record that travels in the log rather than in
  // `audit_logs`, because it has no tenant and no request context (docs/operations/recovery.md, "Where the activation record lives").
  'installation.activated': {
    level: 'warn',
    fields: ['operator', 'reason', 'path', 'transfer_id', 'downtime_seconds', 'backup_age_seconds', 'session_epoch', 'armed_at'],
    description: 'Recovered installation activated for writes',
  },
  // 055: development only — the dev clock was moved or reset.
  'dev.clock_changed': { level: 'warn', fields: ['offset_ms'], description: 'Development clock moved (DEV_TIME_TRAVEL)' },
  'process.started': { level: 'info', fields: ['node', 'pid', 'port'], description: 'Server started and listening' },
  'process.stopping': { level: 'info', fields: ['signal'], description: 'Shutdown signal received, closing connections' },
  // 079 (WP-02 T018): a process lost the lease on a job responsibility it had claimed, so it stopped running it - another
  // process may own that responsibility now, and two owners run every job twice.
  'jobs.ownership_lost': { level: 'error', fields: ['responsibility', 'reason'], description: 'A job responsibility lease was lost, so the responsibility was stopped' },
  // 079 (#280): `queues: null` + `queues_error` is "the counts could not be read", which `queues: {}` used to say as well as "no queues".
  'app.heartbeat': { level: 'info', fields: ['uptime_s', 'queues', 'queues_error', 'disk_free_pct', 'queue_waiting_max'], synthetic: true, description: 'Heartbeat', alert: 'obs-logs-stopped' },
  // 043 (audit 2026-10-25 OPS-01): a readiness check answered 503 — the dependency names only, for obs-not-ready.
  'health.not_ready': { level: 'warn', fields: ['failing'], description: 'Readiness check failed', alert: 'obs-not-ready' },
  // 2026-11-10 (audit AUDT-01): the audit trail is the one record that must not drop silently. `entry_lost` = neither Redis nor the database took the
  // entry (it exists only in this line, without its changes); `write_failed` = the queue's retries are used up and the job is kept in the failed set
  // for the reconcile run to retry.
  'audit.entry_lost': { level: 'error', fields: ['entity_type', 'entity_id', 'action'], errors: true, description: 'An audit entry could not be saved or queued (alert)', alert: 'obs-audit-lost' },
  'audit.write_failed': { level: 'error', fields: ['entity_type', 'entity_id', 'action', 'attempts'], errors: true, description: 'An audit entry stays unsaved after every retry, kept for the reconcile run', alert: 'obs-audit-lost' },
  'drill.error': { level: 'error', fields: ['requested_by'], synthetic: true, description: 'Logging drill test error (harmless)' },
  'visit_activity.notification_failed': { level: 'warn', fields: [], description: 'Staff visit activity notification failed' },
  'job.started': { level: 'debug', fields: ['queue', 'job_name', 'job_id', 'attempt'], description: 'Job started' },
  'job.succeeded': { level: 'info', fields: ['queue', 'job_name', 'job_id', 'attempt', 'ms'], description: 'Job succeeded' },
  'job.failed': { level: 'error', fields: ['queue', 'job_name', 'job_id', 'attempt', 'ms', 'will_retry'], errors: true, description: 'Job failed', alert: 'obs-error-spike' },
  'queue.unavailable': { level: 'warn', fields: ['queue'], errors: true, description: 'Queue or worker connection error', alert: 'obs-dependency-failing' },
  'outbound.call': { level: 'info', fields: ['target', 'operation', 'outcome', 'ms'], description: 'Call to an outside service', alert: 'obs-dependency-failing' },
  'auth.login.succeeded': { level: 'info', fields: ['realm', 'method'], description: 'Sign-in succeeded' },
  'auth.login.failed': { level: 'warn', fields: ['realm', 'reason', 'ip'], description: 'Sign-in refused', alert: 'obs-signin-burst' },
  'auth.account.locked': { level: 'warn', fields: ['realm', 'seconds'], description: 'Account locked after repeated failures' },
  'auth.logout': { level: 'info', fields: ['realm', 'all_devices'], description: 'Signed out' },
  'auth.session.reused': { level: 'warn', fields: ['realm'], description: 'Refresh token reused, every session revoked' },
  'auth.factor.changed': { level: 'info', fields: ['realm', 'change'], description: 'Second factor changed' },
  'auth.password.reset': { level: 'info', fields: ['realm'], description: 'Password reset' },
  'access.denied': { level: 'warn', fields: ['reason', 'key', 'method', 'route'], description: 'Request refused (403)' },
  'rate_limit.hit': { level: 'warn', fields: ['bucket', 'ip'], description: 'Rate limit reached' },
  'role.changed': { level: 'info', fields: ['role_id', 'change'], description: 'Role or role assignment changed' },
  'support_session.started': { level: 'info', fields: ['session_id', 'mode'], description: 'Support session started' },
  'support_session.ended': { level: 'info', fields: ['session_id', 'ended_by'], description: 'Support session ended' },
  'platform.action': { level: 'info', fields: ['action', 'target_type'], description: 'Platform operator action' },
  'message.dispatch.failed': { level: 'warn', fields: ['message_id', 'channel', 'will_retry'], errors: true, description: 'Patient message send attempt failed', alert: 'obs-dependency-failing' },
  'message.sent_unrecorded': { level: 'error', fields: ['message_id', 'provider_message_id'], description: 'A provider accepted a patient message but its row could not be updated (not sent again)' },
  'mail.not_configured': { level: 'warn', fields: ['kind', 'length'], description: 'SMTP not configured, e-mail not sent', alert: 'obs-mail-not-configured' },
  'client.error': { level: 'warn', fields: ['route', 'error_class', 'client_version'], description: 'Client error reported' },
  // 049 (MVP v1.47 §5 SR4): an action that waits for a setup step (a consultation fee, the billing settings) — the step and
  // the route pattern only, never the provider, patient or clinic the answer names.
  'setup.action_refused': { level: 'info', fields: ['item', 'route'], description: 'Action refused until a setup step is done' },
  // 032 (MVP v1.27 §25 part 3): subscription billing — ids and outcomes only, never card details or names.
  'billing.subscription_paid': { level: 'info', fields: ['organization_id', 'subscription_id', 'first'], description: 'Subscription payment confirmed' },
  'billing.payment_failed': { level: 'warn', fields: ['organization_id', 'subscription_id', 'decline', 'retry'], description: 'Subscription charge failed (dunning)' },
  'billing.clinic_status': { level: 'info', fields: ['organization_id', 'from', 'to'], description: 'Clinic status moved by its subscription' },
  'billing.callback': { level: 'info', fields: ['provider', 'type', 'outcome'], description: 'Payment gateway callback handled' },
  'billing.run': { level: 'info', fields: ['renewed', 'failed', 'suspended', 'canceled'], description: 'Hourly billing run finished' },
  // Audit 2026-10-19 (AUD-11/16): money that moved without its record — finance must look at the payment in the console.
  'billing.unapplied_payment': { level: 'error', fields: ['organization_id', 'payment_id'], errors: true, description: 'Payment that paid nothing could not be refunded' },
  'billing.refund_unrecorded': { level: 'error', fields: ['organization_id', 'payment_id', 'amount'], errors: true, description: 'Gateway refund made but not recorded' },
  // 044 (audit FIN-01, FIN-02): a payment applied late, a charge without an answer, an upgrade paid after its period.
  'billing.gateway_amount_mismatch': { level: 'warn', fields: ['organization_id', 'payment_id', 'expected', 'got', 'currency'], errors: true, description: 'Gateway success for another amount or currency - payment left pending' },
  'billing.payment_reconciled': { level: 'info', fields: ['organization_id', 'payment_id'], description: 'Confirmed payment applied by the billing run' },
  'billing.payment_outcome_unknown': { level: 'warn', fields: ['organization_id', 'payment_id'], errors: true, description: 'Card charge got no answer — resumed under the same key' },
  'billing.upgrade_not_applied': { level: 'error', fields: ['organization_id', 'invoice_id', 'reason'], description: 'Upgrade paid but not applied (period ended, or the plan changed since) — finance decides' },
  'billing.upgrade_unresumable': { level: 'error', fields: ['organization_id', 'payment_id', 'reason'], description: 'Upgrade charge without an answer that cannot be resumed (card replaced, period ended) — finance checks the gateway' },
  'billing.payment_unattributed': { level: 'error', fields: ['organization_id', 'payment_id', 'invoice_id'], description: 'Payment on an invoice paid without a recorded payer and several candidates — finance decides' },
} as const satisfies Record<string, LogEventDefinition>;

export type LogEventName = keyof typeof LOG_EVENTS;

type FieldsOf<N extends LogEventName> = { [K in (typeof LOG_EVENTS)[N]['fields'][number]]: unknown } & Record<string, unknown>;

/**
 * Writes one catalogue event. Outside production an unknown name throws (a typo would silently break an alert), and
 * under test a missing required field throws too, so every emitter's own test proves its line is complete.
 */
export const logEvent = <N extends LogEventName>(name: N, fields: FieldsOf<N>, level?: LogLevel): void => {
  const entry = (LOG_EVENTS as Record<string, LogEventDefinition>)[name];
  if (!entry) {
    if (!isProduction) throw new Error(`Unknown log event "${String(name)}" — add it to LOG_EVENTS (shared/log/events.ts)`);
    logger.warn('Unknown log event', { event: String(name) });
    return;
  }
  if (isTest) {
    const missing = entry.fields.filter((field) => !(field in fields));
    if (missing.length) throw new Error(`Log event "${name}" is missing ${missing.join(', ')}`);
  }
  logger.log(level ?? entry.level, entry.description, { ...fields, event: name, ...(entry.synthetic ? { synthetic: true } : {}) });
};
