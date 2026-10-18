# Contract — Event catalogue (initial)

Source of truth in code: `server/src/shared/log/events.ts` (`LOG_EVENTS`). The runbook table is checked against it by a
test. Common fields (`reference`, `user_id`, `organization_id`, `operator_id`, `support_session`) come from the request
context and are not repeated below.

| Event | Level | Required fields | Emitted by | Alert |
|---|---|---|---|---|
| `http.request` | info (http for 2xx/3xx is fine to keep at info) | `method`, `route`, `status`, `ms`, `bytes`, `ip` | access-log middleware | 5xx ratio |
| `http.error` | error | `method`, `route`, `status`, error fields | error middleware (5xx only) | error spike |
| `process.crashed` | error | error fields | `uncaughtException` | error spike |
| `process.unhandled_rejection` | error | error fields | `unhandledRejection` | error spike |
| `process.started` | info | `node`, `pid` | `server.ts` after listen | — |
| `process.stopping` | info | `signal` | graceful shutdown | — |
| `app.heartbeat` | info | `uptime_s`, `queues` (backlog counts) | `server.ts` every 60 s (`synthetic`) | logs stopped |
| `drill.error` | error | `requested_by` (operator id or `script`) | log drill (`synthetic`) | — |
| `job.started` | debug | `queue`, `job_name`, `job_id`, `attempt` | worker instrumentation | — |
| `job.succeeded` | info | `queue`, `job_name`, `job_id`, `attempt`, `ms` | worker instrumentation | — |
| `job.failed` | error (warn when `will_retry`) | `queue`, `job_name`, `job_id`, `attempt`, `ms`, `will_retry`, error fields | worker instrumentation | error spike |
| `queue.unavailable` | warn | `queue`, error fields | queue error handlers | dependency failing |
| `outbound.call` | info (debug for storage reads) / warn on failure | `target`, `operation`, `outcome`, `ms`; optional `status`, `message_id`, `length`; error fields on failure | `timedCall`, development `log` channel driver | dependency failing |
| `auth.login.succeeded` | info | `realm` (`clinic`/`platform`), `method` (`password`/`code`/`recovery_code`/`passkey`/`quick_dev`) | auth, mfa, platform-auth services | — |
| `auth.login.failed` | warn | `realm`, `reason` (`unknown_account`/`wrong_password`/`locked`/`inactive`/`factor_failed`/`challenge_expired`), `ip` | same | sign-in burst |
| `auth.account.locked` | warn | `realm`, `seconds` | lockout | — |
| `auth.logout` | info | `realm`, `all_devices` | logout | — |
| `auth.session.reused` | warn | `realm` | refresh reuse detection | — |
| `auth.factor.changed` | info | `realm`, `change` (`enabled`/`disabled`/`reset`/`codes_regenerated`/`passkey_added`/`passkey_removed`) | mfa / platform-auth | — |
| `auth.password.reset` | info | `realm` | reset-password | — |
| `access.denied` | warn | `resource`, `action`, `reason` (`permission`/`module_not_entitled`/`tenant_status`/`support_session`/`platform_realm`) | role / entitlement / tenant-status / support / platform-role middleware | — |
| `rate_limit.hit` | warn | `bucket`, `ip` | rate-limit middleware | — |
| `role.changed` | info | `role_id`, `change` (`created`/`permissions_updated`/`deleted`/`assigned`/`unassigned`) | role / user services | — |
| `support_session.started` | info | `session_id`, `mode` | support session service | — |
| `support_session.ended` | info | `session_id`, `ended_by` | support session service | — |
| `platform.action` | info | `action` (platform audit action name), `target_type` | platform audit middleware (writes only) | — |
| `message.dispatch.failed` | warn | `message_id`, `channel`, `will_retry` | message worker (content never logged) | dependency failing |
| `mail.not_configured` | warn | `kind` (template key), `length` | mailer fallback | — |
| `client.error` | warn | `route`, `error_class`, `client_version` | client-error module | — |

Names never change once released; a renamed event keeps the old name in the catalogue as `deprecated` for one release.
