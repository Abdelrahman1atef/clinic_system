# Logging runbook

Operational logging for the clinic platform (feature 029, MVP §3 *Deployment & Operations* O3/O4, §17 rule 10, §22).
Readers: the operator team. English only (operator infrastructure, not product UI).

- **Operational logs** (this runbook): how the system behaved — requests, jobs, outbound calls, errors, security
  signals. Operators only, never shown to a clinic, kept **30 days** by default, never carrying patient data, patient
  names or secrets.
- **Audit logs** (MVP §17, §25 P29 — unchanged): who changed what. Stored in the database, immutable, shown on the
  clinic and platform audit screens, kept by the clinic's rules. Operational logs never replace them.

Contents: [Line schema](#line-schema) · [Event catalogue](#event-catalogue) · [Settings](#settings) ·
[Running the stack](#running-the-stack) · [Masking](#masking) · [Finding a request](#finding-a-request-60-seconds) ·
[Alerts](#alerts) · [Retention](#retention) · [Access](#access-to-the-log-screen) ·
[Network addresses](#network-addresses) · [Buffering and loss](#buffering-and-the-loss-guard) ·
[Drill](#the-logging-drill) · [Appendix — Gap audit](#appendix--gap-audit-2026-10-18)

## Line schema

Every service writes **one JSON object per line** to its standard output (`LOG_FORMAT=json`, the default everywhere but
development). Full contract: `specs/029-production-observability/contracts/log-line.md`.

| Field | When | Notes |
|---|---|---|
| `timestamp` | always | ISO-8601 UTC with milliseconds |
| `level` | always | `error`, `warn`, `info`, `http`, `debug` — a store label |
| `message` | always | a string literal at the call site, never interpolated; for an event, the catalogue description |
| `service` | always | `api`, `web` (reverse proxy), `backup`, `loki`, `alloy`, `grafana` — a store label |
| `env` | always | `production`, `staging`, `development` (`APP_ENV`) — a store label |
| `version` | api, web | the 12-character source revision the image was built from (`dev` locally) |
| `reference` | in a request or a job run | the 8-character reference users read out; the same value is in the `X-Request-Id` response header, every error message and the proxy's line |
| `origin_reference` | job runs | the request that queued the job |
| `event` | events | a name from the [catalogue](#event-catalogue) |
| `user_id`, `organization_id` | signed-in clinic requests, jobs | uuids |
| `operator_id` | console (platform) requests | uuid |
| `support_session` | support-session requests | `true` |
| `synthetic` | heartbeat, drill | `true` — excluded from every alert and dashboard figure except the heartbeat rule |
| `truncated` | rarely | the line was over 8 KB and its largest fields were cut |
| `error_class`, `error_code`, `error_message`, `stack` | errors | first message line ≤ 200 characters, stack frames only — never the rest of the message (a database error's message can echo submitted values) |
| `trace_id` | never (reserved) | for a later tracing increment |

Rules: string values are cut at 500 characters (stack frames at 2,000); a line never exceeds 8 KB; only `patient_id` may
identify a patient; request and response bodies, query values and request headers are never logged.

## Event catalogue

Source of truth: `server/src/shared/log/events.ts` (`LOG_EVENTS`); `server/tests/observability/runbook.test.ts` fails when
this table and the catalogue differ. Common fields (`reference`, `user_id`, `organization_id`, `operator_id`,
`support_session`) are not repeated. *errors* = the line also carries the error fields.

| Event | Level | Fields | Errors | Synthetic | Meaning |
|---|---|---|---|---|---|
| `http.request` | info | `method`, `route`, `status`, `ms`, `bytes`, `ip` | — | — | Request handled |
| `http.error` | error | `method`, `route`, `status` | yes | — | Unhandled request error |
| `process.crashed` | error | — | yes | — | Uncaught exception, the process stops |
| `process.unhandled_rejection` | error | — | yes | — | Unhandled promise rejection |
| `process.started` | info | `node`, `pid`, `port` | — | — | Server started and listening |
| `process.stopping` | info | `signal` | — | — | Shutdown signal received, closing connections |
| `dev.clock_changed` | warn | `offset_ms` | — | — | Development clock moved (DEV_TIME_TRAVEL) |
| `app.heartbeat` | info | `uptime_s`, `queues`, `disk_free_pct`, `queue_waiting_max` | — | yes | Heartbeat |
| `health.not_ready` | warn | `failing` | — | — | Readiness check failed |
| `audit.entry_lost` | error | `entity_type`, `entity_id`, `action` | yes | — | An audit entry could not be saved or queued (alert) |
| `audit.write_failed` | error | `entity_type`, `entity_id`, `action`, `attempts` | yes | — | An audit entry stays unsaved after every retry, kept for the reconcile run |
| `drill.error` | error | `requested_by` | — | yes | Logging drill test error (harmless) |
| `job.started` | debug | `queue`, `job_name`, `job_id`, `attempt` | — | — | Job started |
| `job.succeeded` | info | `queue`, `job_name`, `job_id`, `attempt`, `ms` | — | — | Job succeeded |
| `job.failed` | error | `queue`, `job_name`, `job_id`, `attempt`, `ms`, `will_retry` | yes | — | Job failed |
| `queue.unavailable` | warn | `queue` | yes | — | Queue or worker connection error |
| `outbound.call` | info | `target`, `operation`, `outcome`, `ms` | — | — | Call to an outside service |
| `auth.login.succeeded` | info | `realm`, `method` | — | — | Sign-in succeeded |
| `auth.login.failed` | warn | `realm`, `reason`, `ip` | — | — | Sign-in refused |
| `auth.account.locked` | warn | `realm`, `seconds` | — | — | Account locked after repeated failures |
| `auth.logout` | info | `realm`, `all_devices` | — | — | Signed out |
| `auth.session.reused` | warn | `realm` | — | — | Refresh token reused, every session revoked |
| `auth.factor.changed` | info | `realm`, `change` | — | — | Second factor changed |
| `auth.password.reset` | info | `realm` | — | — | Password reset |
| `access.denied` | warn | `reason`, `key`, `method`, `route` | — | — | Request refused (403) |
| `rate_limit.hit` | warn | `bucket`, `ip` | — | — | Rate limit reached |
| `role.changed` | info | `role_id`, `change` | — | — | Role or role assignment changed |
| `support_session.started` | info | `session_id`, `mode` | — | — | Support session started |
| `support_session.ended` | info | `session_id`, `ended_by` | — | — | Support session ended |
| `platform.action` | info | `action`, `target_type` | — | — | Platform operator action |
| `message.dispatch.failed` | warn | `message_id`, `channel`, `will_retry` | yes | — | Patient message send attempt failed |
| `message.sent_unrecorded` | error | `message_id`, `provider_message_id` | — | — | A provider accepted a patient message but its row could not be updated (not sent again) |
| `mail.not_configured` | warn | `kind`, `length` | — | — | SMTP not configured, e-mail not sent |
| `client.error` | warn | `route`, `error_class`, `client_version` | — | — | Client error reported |
| `setup.action_refused` | info | `item`, `route` | — | — | 049: an action refused until a setup step is done (`consultation_fees` / `billing`, MVP v1.47 §5 SR4) — never the provider or patient |
| `billing.subscription_paid` | info | `organization_id`, `subscription_id`, `first` | — | — | Subscription payment confirmed |
| `billing.payment_failed` | warn | `organization_id`, `subscription_id`, `decline`, `retry` | — | — | Subscription charge failed (dunning) |
| `billing.clinic_status` | info | `organization_id`, `from`, `to` | — | — | Clinic status moved by its subscription |
| `billing.callback` | info | `provider`, `type`, `outcome` | — | — | Payment gateway callback handled |
| `billing.run` | info | `renewed`, `failed`, `suspended`, `canceled` | — | — | Hourly billing run finished (also carries `busy` and `lock_lost`; logged as error when the run lost its lock and stopped) |
| `billing.unapplied_payment` | error | `organization_id`, `payment_id` | yes | — | A payment that paid nothing (its invoice was paid or voided first) could not be refunded — finance refunds it from the console |
| `billing.refund_unrecorded` | error | `organization_id`, `payment_id`, `amount` | yes | — | A gateway refund went through but its credit note could not be recorded — repeating the same refund replays the gateway's answer and records it |
| `billing.gateway_amount_mismatch` | warn | `organization_id`, `payment_id`, `expected`, `got`, `currency` | yes | — | FIN-09: the gateway confirmed a success for another amount or currency than the payment was made for — the payment is left pending for a person to look at |
| `billing.payment_reconciled` | info | `organization_id`, `payment_id` | — | — | 044: the billing run applied a payment the gateway had confirmed but that had not paid its invoice (FIN-01) |
| `billing.payment_outcome_unknown` | warn | `organization_id`, `payment_id` | yes | — | 044: a card charge got no answer; it stays pending and is resumed under the same key (FIN-02) |
| `billing.upgrade_not_applied` | error | `organization_id`, `invoice_id`, `reason` | — | — | 044: an upgrade was paid but not applied — its period ended or the plan changed since (`period_ended` / `plan_changed`); finance refunds or applies it by hand |
| `billing.upgrade_unresumable` | error | `organization_id`, `payment_id`, `reason` | — | — | 044: an upgrade charge without an answer cannot be resumed (`card_replaced`, `period_ended`, `no_card_or_plan`) — finance looks the payment id up in the gateway |
| `visit_activity.notification_failed` | warn | — | — | — | A patient activity notice could not be delivered to staff |
| `billing.payment_unattributed` | error | `organization_id`, `payment_id`, `invoice_id` | — | — | 044: a payment on an invoice an older release marked paid without naming its payer, with several candidates — finance decides, nothing is refunded automatically |

Names never change once released; a renamed event keeps the old name as deprecated for one release.

## Settings

API (`server/.env`, `deploy/.env*`):

| Variable | Default | Meaning |
|---|---|---|
| `LOG_LEVEL` | `debug` in development, `error` under test, `info` elsewhere | minimum level written: `error`, `warn`, `info`, `http`, `debug` (anything else refuses to start). Under test the level, not silence, keeps the suite quiet: an unexpected 500 prints its class, route and stack (#19) |
| `LOG_FORMAT` | `pretty` in development, `json` elsewhere | output layout; the fields are the same |
| `SERVICE_NAME` | `api` | the `service` field |
| `APP_VERSION` | the image's build argument; `dev` (or the git revision in development) | the `version` field, `GET /health`, the error-tracking release |
| `APP_ENV` | — | the `env` field (existing) |
| `TRUST_PROXY` | `0` | proxy hops trusted for the client address and an incoming `X-Request-Id` (existing) |

Observability profile (`deploy/.env*`, read by `deploy/compose.observability.yaml`):

| Variable | Default | Meaning |
|---|---|---|
| `LOGS_HOST` | `logs.localhost` | the log screen's host behind Caddy |
| `LOG_RETENTION_DAYS` | `30` | hot retention, 7–90 (deploy refuses another value) |
| `GRAFANA_ADMIN_PASSWORD_FILE` | `./secrets/grafana_admin_password` | the first administrator's password, read from a file |
| `GRAFANA_ALERT_EMAILS` | empty | comma-separated alert recipients; empty = no contact point (see [Alerts](#alerts)) |
| `LOG_DAILY_BUDGET_MB` | `500` | per-service daily volume alert threshold |
| `LOG_MAX_SIZE` / `LOG_MAX_FILE` | `50m` / `5` | Docker log rotation per container — the on-disk buffer (base `compose.yaml`) |
| `PLATFORM_ALLOWED_IPS` | — | the operator allow-list, shared with the console (existing) |
| `SMTP_*` | — | alert e-mail (existing) |

Drill script only (never in the API's own environment): `LOG_DRILL_TOKEN` (a platform owner's access token) and
`LOKI_QUERY_URL` (default `http://localhost:3100`).

## Running the stack

The stack (Grafana Loki = store, Grafana Alloy = collector, Grafana = search, dashboards, alerts) is optional and runs next
to the application from one compose override; with it off, every service still logs to its own output exactly as before.

```sh
cd deploy
mkdir -p secrets && printf '%s' '<a strong password>' > secrets/grafana_admin_password   # once
docker compose -f compose.yaml -f compose.observability.yaml --profile local-services --env-file .env up -d
```

- Open `https://<LOGS_HOST>` from an allowed address and sign in as `admin` with the password from the secret file.
- Loki and Alloy publish no port and sit on an internal network; Alloy reads container output through the Docker socket
  mounted read-only. The application only writes to its own output — it has no access to the store.
- Configuration lives in `deploy/observability/` (Loki, Alloy, the `logs.caddy` site, Grafana provisioning and dashboards).
  Dashboards and alert rules are read-only in the UI: change them in the repository and redeploy.
- Production: keep the stack on the same host for the pilot; a separate host is recommended later.

## Masking

Applied last, before a line leaves the API (`server/src/shared/redact.ts`), and by the proxy's log filter:

1. **Keys** (any case, any depth) → `[redacted]`: passwords, tokens, secrets, authorization, cookies, phone, WhatsApp,
   national id, e-mail, notes, complaint, diagnosis, medical, allergies, medication, chronic, body, recipient, `to`,
   subject, `text`, `html`, content, preview, `code`, one-time codes (`otp`), recovery codes, hand-off codes, card, CVV,
   IBAN, API keys, credentials, first / last / middle / full / Arabic / patient names, address, date of birth.
2. **Values** in every string (the message included) → `[redacted:<kind>]`: e-mail addresses, phone numbers (9–15
   digits), Saudi national ids / iqamas (10 digits starting 1 or 2), card numbers (13–19 digits passing Luhn), JWTs, and
   `token=` / `code=` / `key=` / `secret=` URL parameters (`…=[redacted]`). Identifier fields (`*_id`, `reference`,
   `version`, `timestamp`) are not value-scanned.
3. **Paths**: `url` / `path` / `uri` lose their query; the proxy writes `?…` in place of any query.
4. **Size**: strings ≤ 500 characters, lines ≤ 8 KB.

The build fails (`server/tests/architecture/logging.test.ts`) on `console.*` in application code, a non-literal log
message, a logger call passing a body, headers, a query or a patient object, and an event name missing from the catalogue.

## Finding a request (60 seconds)

1. Take the reference — from the user ("reference 7K2M9Q4X" on the error message) or the `X-Request-Id` response header.
2. Grafana → *Clinic platform* → **Request by reference** → paste it into *reference*.
3. Every line of that request appears in order: the proxy's line (`service=web`), the API's `http.request` line (route,
   status, duration, user, clinic), any application line, and the `http.error` line with the error class and stack frames.
4. A job queued by the request: search the reference in *origin_reference* (same dashboard, second panel).

Other saved searches: **Errors — last hour**, **By clinic** (`organization_id`), **By user** (`user_id`),
**API overview** (request rate, error rate, p50 / p95, top error classes), **Jobs & outbound**, **Security events**.

## Alerts

Grafana-managed rules, provisioned from `deploy/observability/grafana/provisioning/alerting/` (thresholds:
`specs/029-production-observability/contracts/alerts.md`). Notifications go to the `owner-email` contact point
(`GRAFANA_ALERT_EMAILS`, sent through `SMTP_*`). **When `GRAFANA_ALERT_EMAILS` is empty no contact point is
provisioned**: the *API overview* dashboard shows "No alert channel configured" and firing alerts are only visible under
*Alerting → Alert rules* — set the variable before go-live. Alert text names the condition, the service and a dashboard
link; it never contains personal data.

<a id="alert-obs-error-spike"></a>
### alert-obs-error-spike — error rate jumped

More than five times the usual error lines (last 5 minutes vs the previous hour) and at least 10. **First response**:
open *Errors — last hour*, group by `error_class` / `route`; check the latest deploy (`version`) — roll back
(`deploy/scripts/rollback.sh`) if the spike started with it; otherwise follow the top error's reference.

<a id="alert-obs-5xx-ratio"></a>
### alert-obs-5xx-ratio — server errors over 2 %

More than 2 % of requests answered 5xx in 5 minutes (at least 50 requests). **First response**: *API overview* → which
routes; `GET /health/ready` — a failing database, Redis or storage shows there; follow `docs/operations/incident-response.md`.

<a id="alert-obs-signin-burst"></a>
### alert-obs-signin-burst — sign-in failures from one address

More than 10 failed sign-ins from one address in 5 minutes (security). **First response**: *Security events* → the
address and the `reason` mix (`unknown_account` = guessing accounts, `wrong_password` = guessing a password). The
sign-in rate limit and the account lock-out already apply; block the address at the firewall if it continues and tell
the clinic owner if one account is targeted.

<a id="alert-obs-logs-stopped"></a>
### alert-obs-logs-stopped — no heartbeat for 10 minutes

The API writes `app.heartbeat` every minute; none arrived for 10 minutes. Either the API is down or the pipeline is.
**First response**: `docker compose ps` — is `api` running and healthy? Then `alloy` and `loki` (`docker compose logs
alloy`). While the pipeline is down, lines wait in each container's capped Docker log; fix it before the rotation (see
[Buffering](#buffering-and-the-loss-guard)).

<a id="alert-obs-dependency-failing"></a>
### alert-obs-dependency-failing — an outside service keeps failing

Five or more failed calls to one target (`whatsapp`, `meta_graph`, `sms_gateway`, `smtp`, `s3`, `error_tracking`), queue
errors or failed message sends in 5 minutes. **First response**: *Jobs & outbound* → the target and `error_class` /
`status`; check the provider's status page and the channel credentials (console → clinic → Channels). Patient messages
retry with back-off and stay queued.

<a id="alert-obs-process-crash"></a>
### alert-obs-process-crash — the API crashed

An uncaught exception stopped the process (`process.crashed`); Docker restarts it. **First response**: open the line —
error class and stack frames; check whether it repeats (crash loop → roll back).

<a id="alert-obs-volume-budget"></a>
### alert-obs-volume-budget — daily log volume over budget

A service wrote more than `LOG_DAILY_BUDGET_MB` in 24 hours — usually a logging loop or an attack. **First response**:
find the dominant `event` / `message` for that service; fix or roll back; the budget protects the disk.

The four rules below were added by 043 (audit 2026-10-25 OPS-01). They run only with the log stack on
(`OBSERVABILITY=true`); the external heartbeat monitor behind `BACKUP_HEARTBEAT_URL` and an external uptime monitor on
`/health/ready` stay the off-host minimum (`docs/operations/go-live-checklist.md`).

<a id="alert-obs-backup-failed"></a>
### alert-obs-backup-failed — a backup run failed

`deploy/backup/backup.sh` logged `{"event":"backup_failed","reason":…}` in the last 65 minutes. **First response**: read
the backup container's log (`docker compose logs --since 2h backup`) — the reason names the step (`pg_dump`, `manifest`,
`encrypt-*`, `upload-*`); fix it (remote credentials, disk, the bypass role) and run `docker compose exec backup
/backup.sh` once by hand until it prints `backup: ok`.

<a id="alert-obs-backup-missing"></a>
### alert-obs-backup-missing — no successful backup for 2 hours

No `backup: ok` line for two hours: the backup container is stopped, its cron is not running, or every run failed.
**First response**: `docker compose ps backup` (start it with `docker compose up -d backup`), then as above. This is the
same signal as the external heartbeat monitor, from inside the stack.

<a id="alert-obs-disk-low"></a>
### alert-obs-disk-low — disk almost full

The API's heartbeat reports less than 10 % free on the disk holding the uploads — on a single-VM pilot also the database
and the backup work folder. **First response**: free space before PostgreSQL stops writing — `docker image prune`, the
container log files, old files under the backup work folder; then plan a larger disk.

<a id="alert-obs-not-ready"></a>
### alert-obs-not-ready — the API is not ready

`/health/ready` answered 503 at least three times in five minutes (`health.not_ready` names the failing dependency:
`database`, `redis` or `storage`). While it fails the proxy serves the maintenance page. **First response**: restore the
named dependency (`docs/operations/incident-response.md`).

The two rules below and the second channel were added by 044 (audit OPS-01, Wave 1).

<a id="alert-obs-tls-failing"></a>
### alert-obs-tls-failing — a certificate could not be obtained or renewed

The proxy (`service="web"`) logged an error from its certificate manager (`tls.obtain` / `tls.renew` / on-demand) in the
last hour. Caddy renews 30 days before expiry, so this is weeks of warning — but a clinic address or the console can go
dark when it expires. **First response**: read the error (`docker compose logs web | grep '"logger":"tls'`): DNS not
pointing at the server, port 80/443 blocked, the ACME rate limit, or `/internal/tls-ask` refusing an on-demand host.

<a id="alert-obs-queue-backlog"></a>
### alert-obs-queue-backlog — a job queue stays backed up

For 15 minutes the longest waiting queue (`queue_waiting_max` on the heartbeat) stayed above 500 jobs: messages,
reminders or audit entries are not keeping up. **First response**: the console's *Health* page lists the queues; check
Redis, the worker's errors (`event="job.failed"`) and an outside service (WhatsApp, SMS, SMTP) that may be slow.

<a id="alert-obs-audit-lost"></a>
### alert-obs-audit-lost — an audit entry was lost or is stuck

The audit trail (spec §17) is written through a queue. `audit.entry_lost` means neither Redis nor the database took an entry (it exists only as this
log line, with no changes in it); `audit.write_failed` means the queue used up its ten attempts (about 8.5 minutes) and the entry is **kept** in
the failed set for 14 days. A server retries every kept entry at start-up and every ten minutes (`reconcileFailedAudit`), so a stuck entry heals by
itself once the database is back. **First response**: restore the database or Redis (`docs/operations/incident-response.md`); then confirm the
alert stops. An `audit.entry_lost` line is a real gap: note the entity and time in the incident record, because the audit log cannot be rebuilt.

<a id="alert-obs-mail-not-configured"></a>
### alert-obs-mail-not-configured — the platform's e-mails are being dropped

Production runs without `SMTP_HOST`, so password resets, invitations and sign-up verification e-mails are not sent: the mailer logs `mail.not_configured`
(the kind of mail and the length of the text, never the address) and drops them. The API also warns once at start-up. A clinic's own SMTP settings
(patient messages) do not cover these. **First response**: set `SMTP_HOST` and the other `SMTP_*` values in `deploy/.env` (`docs/operations/deployment.md`
§3) and redeploy; people who asked for a reset in the meantime must ask again.

### A second channel for paging

`GRAFANA_ALERT_EMAILS` gets every alert. Set `GRAFANA_ALERT_WEBHOOK_URL` as well (an on-call / paging service's incoming
webhook, or a chat webhook) and every **critical** and **security** alert is also posted there — e-mail alone is not a
page. Either may be set without the other; with neither, nothing is delivered (the API overview dashboard says so).

## Retention

Hot retention is `LOG_RETENTION_DAYS` (default 30, allowed 7–90); Loki's compactor deletes older lines automatically.
There is no warm or cold tier for operational logs. Audit logs keep their own retention in the database (and the hourly
encrypted backups — `docs/operations/backup-restore.md`).

## Access to the log screen

- Reachable only through Caddy at `https://<LOGS_HOST>` and only from `PLATFORM_ALLOWED_IPS` (others get 403).
- Personal accounts only — no shared account. The platform owner is the Grafana administrator; every other operator gets
  **Viewer**. Self sign-up and anonymous access are off.
- **Create an account**: Grafana → *Administration → Users → New user* (name, e-mail, a temporary password) → the person
  changes it at first sign-in. Remove the account when the person leaves.
- **Rotate the administrator password**: change it in Grafana (*Profile → Change password*), then write the new value to
  the secret file so a rebuilt container starts with it.
- The admin password comes from `GRAFANA_ADMIN_PASSWORD_FILE`; the default `admin/admin` never works.

## Network addresses

Lines for `http.request`, `auth.*`, `rate_limit.hit` and the proxy carry the caller's full address (`ip`). This is a
documented security necessity — detecting sign-in bursts and abuse per address needs it (GDPR Recital 49, network and
information security) — and the address lives only as long as the hot retention window. It is never shown outside the
operator log screen.

## Buffering and the loss guard

The application never waits on logging: it writes to its own output. Docker keeps each container's output in a capped
file (`LOG_MAX_FILE` × `LOG_MAX_SIZE`, default 5 × 50 MB per service — hours of pilot traffic); Alloy reads from it,
remembers its position, and retries Loki forever. When Loki or Alloy comes back, delivery resumes where it stopped.

Lines can be lost only if an outage outlasts the rotation. The guard is **alert-obs-logs-stopped**: it fires after 10
minutes without a delivered heartbeat, long before the buffer rotates. An unattended outage past the rotation loses the
oldest buffered lines.

**Short one-off containers**: Alloy looks for new containers every 15 seconds. A `docker compose run --rm …` job that
starts and exits in a few seconds can be gone — with its log file — before Alloy sees it, so its lines never reach the
store (found in the 2026-10-18 drill: a 3-second job's lines were missing, the same job kept alive 50 seconds was
collected). The long-running `api`, `web` and job containers are unaffected. For a short job whose output matters, read
it from the command's own output, or run it without `--rm` and remove the container a minute later.

## The logging drill

Proves the pipeline end to end with a harmless, tagged `drill.error` line (`synthetic: true`, ignored by alerts).

- **Production**: console → *Health* → **Run logging drill** (platform owner only, step-up) → the reference is shown;
  paste it into *Request by reference* — it must appear within 60 seconds. Recorded in the platform audit as
  `health.log_drill`; at most 5 drills per operator per 10 minutes.
- **Script**: `node dist/cli/log-drill.js` (or `npx tsx scripts/log-drill.ts`) — with `LOG_DRILL_TOKEN` it calls the
  console's drill route; without it (development and staging only) it writes the line itself; then it polls
  `LOKI_QUERY_URL` until the reference is found (`found in <n> s`) or 60 seconds pass (exit 1).
- **Spike drill** (development / staging only): `npx tsx scripts/log-drill.ts --errors 60` writes 60 real (non-synthetic)
  test errors to fire alert-obs-error-spike.
- **On a compose staging stack** the API network cannot reach Loki (by design), so run the script as a container of the
  project on the `observability` network — its lines are collected like the API's and it can poll the store:
  `docker run --rm --network deploy_observability --label com.docker.compose.project=deploy --label
  com.docker.compose.service=api --env-file deploy/.env -e LOKI_QUERY_URL=http://loki:3100
  ghcr.io/<owner>/clinic-api:<tag> node dist/cli/log-drill.js --base-url http://unused`. The spike drill needs no store
  access: `docker compose … run --rm --no-deps api node dist/cli/log-drill.js --errors 60`.

## Appendix — Gap audit (2026-10-18)

The playbook's production-readiness checklist (`docs/production_logging_playbook_extracted.md` §7) against the code on
`master` at `795843e` (028 merged), re-verified at the start of implementation on the 029 branch (no code had changed;
new findings below). Status: **Met** (nothing built), **Partly** (extended), **Missing** (built), **N/A** (out of scope,
with reason). `server/tests/observability/audit-coverage.test.ts` fails when an item is missing or has no status.

### Structure

| # | Checklist item | Status | Evidence at the start | Decision | Requirement | Outcome (029) |
|---|---|---|---|---|---|---|
| S1 | One shared logger; no stray `console.*` | **Partly** | `server/src/config/logger.ts` (winston) used by ~140 call sites; one `console.error` in `src/shared/deployment.ts:15`; no test forbade new ones | Replace it; architecture test | FR-016 | Met — `deployment.ts` uses the logger; `tests/architecture/logging.test.ts` forbids `console.*` outside `src/cli/` |
| S2 | JSON output in staging and production | **Met** | `logger.ts` `format.json()` when `NODE_ENV=production` (staging runs `NODE_ENV=production`) | Keep; add `LOG_FORMAT` | FR-002 | Met — `LOG_FORMAT=json` by default outside development |
| S3 | UTC ISO-8601 timestamps with milliseconds | **Partly** | production ISO; development `HH:mm:ss`; Caddy logged nothing | ISO everywhere in JSON; Caddy `time_format iso8601` | FR-002 | Met |
| S4 | `service`, `env`, `version` on every line | **Missing** | no such fields; `/health` without version; images not stamped | `defaultMeta` + `APP_VERSION` build argument | FR-002, FR-003 | Met — every line; `GET /health` `version`; error-tracking release |
| S5 | Request id generated, propagated, returned in `X-Request-ID` | **Partly** | `middleware/request-context.middleware.ts` makes the 8-character reference, `X-Request-Id`, every line and error envelope; Caddy neither stripped a browser's header nor logged the reference; jobs had no per-run reference | Trusted-proxy acceptance, Caddy strip + log, per-run job reference; one name: `reference` | FR-006 | Met |
| S6 | `user_id` on authenticated lines | **Met** | `setContextActor` from `authenticate`; logger adds `user_id`, `organization_id` | Extend to `operator_id`, `support_session` | FR-007 | Met — operator and support-session marker added |
| S7 | Stable event names | **Missing** | no `event` field; free sentences | Catalogue + `logEvent()` | FR-005 | Met — `shared/log/events.ts`, tested both ways |

### Levels

| # | Checklist item | Status | Evidence at the start | Decision | Requirement | Outcome (029) |
|---|---|---|---|---|---|---|
| L1 | Level controlled by `LOG_LEVEL` | **Met** | `env.LOG_LEVEL` → `createLogger({ level })` | Keep; validate the value | FR-004 | Met — an invalid value refuses to start |
| L2 | INFO in production, DEBUG locally | **Partly** | default `info` everywhere | Default by `NODE_ENV` | FR-004 | Met |
| L3 | Global handlers for unhandled exceptions / rejections | **Partly** | `server.ts` handled both; the rejection lost its stack; the crash exited before the last line flushed | Stack in both; flush before exit (2 s cap) | FR-008 | Met — `shared/log/process.ts` |
| L4 | Exceptions logged once, with stack | **Partly** | `error.middleware.ts` logged once but with the body, query and cookie/authorization headers; the stack's first line repeated the message (a Prisma validation message embeds call arguments); ~80 call sites logged `err.message` raw | `errorFields()`; no body/query/headers | FR-008, FR-013, FR-017 | Met — every logged error goes through `errorFields()` |

### Coverage

| # | Checklist item | Status | Evidence at the start | Decision | Requirement | Outcome (029) |
|---|---|---|---|---|---|---|
| C1 | Access-log middleware on every route | **Met** | `middleware/access-log.middleware.ts` (method, path, status, ms, bytes) | `event: http.request`, route pattern, `ip`, skip `/health*` | FR-002 | Met |
| C2 | External calls with duration and outcome | **Missing** | channels, S3 storage, Meta Graph had no timing lines | `timedCall()` | FR-010 | Met — `shared/log/outbound.ts` at every provider call |
| C3 | Background jobs at start, end, failure | **Partly** | 8 BullMQ workers, each its own failure warning; no start / success / duration | `instrumentWorker()` for all | FR-009 | Met — `shared/log/jobs.ts` |
| C4 | Security and audit events logged | **Partly** | audit tables cover writes; operational lines only for lock-outs | Security events in the catalogue | FR-011 | Met — `auth.*`, `access.denied`, `rate_limit.hit`, `role.changed`, `support_session.*`, `platform.action` |

### Safety

| # | Checklist item | Status | Evidence at the start | Decision | Requirement | Outcome (029) |
|---|---|---|---|---|---|---|
| F1 | Redaction for passwords, tokens, cookies, authorization | **Met** | `shared/redact.ts` key list (keys only; values never scanned; no recipient / subject / text / codes / card / names / address) | Extend keys; add value patterns | FR-012 | Met — keys + value patterns, each tested |
| F2 | No raw request bodies by default | **Partly** | the error handler logged `body` (masked) and `query` | Remove | FR-013 | Met |
| F3 | User input as fields, never concatenated | **Partly** | `shared/channels/log.ts:13` built the message from recipient and text | Literal messages (architecture test); fix `log.ts` | FR-014, FR-015 | Met |
| F4 | Codebase searched for secrets in logging calls | **Partly** | `shared/mailer.ts:65` logged `to`, `subject`, `text` with SMTP unset — a password-reset link reached the log (reproduced 2026-10-18) | Log kind and length only; scan test | FR-015, FR-016 | Met — `mail.not_configured`; scans in CI |

### Centralisation

| # | Checklist item | Status | Evidence at the start | Decision | Requirement | Outcome (029) |
|---|---|---|---|---|---|---|
| Z1 | Logs to stdout; a collector ships them | **Partly** | stdout only, Docker `json-file` without a cap; no collector; Caddy access log off | Alloy; json-file caps; Caddy log | FR-018, FR-019 | Met |
| Z2 | All services and environments in one store | **Missing** | — | Loki | FR-018 | Met — optional compose override |
| Z3 | TLS transport and buffering during an outage | **Missing** | — | internal network; capped Docker logs + Alloy's retry | FR-019, FR-021 | Met — internal network (no TLS needed on one host); buffering as [above](#buffering-and-the-loss-guard) |
| Z4 | Role-restricted access to production logs | **Missing** | — | Grafana behind the allow-list, personal accounts | FR-021 | Met |
| Z5 | Optional: OpenTelemetry traces with `trace_id` | **N/A** | out of scope (spec) | `trace_id` reserved, never filled | — | Deferred — a later tracing increment |

### Operations

| # | Checklist item | Status | Evidence at the start | Decision | Requirement | Outcome (029) |
|---|---|---|---|---|---|---|
| O1 | Day-one alerts (errors, 5xx, logs stopped) | **Missing** | — | Grafana rules (contracts/alerts.md) | FR-024, FR-025 | Met — seven rules |
| O2 | Retention policy hot / warm / cold | **Missing** | audit logs: database, immutable, backed up hourly (026) | Hot 30 days, configurable; warm/cold N/A | FR-022 | Met (hot); warm/cold deferred (spec) |
| O3 | Saved searches by request id, errors last hour | **Missing** | — | Provisioned dashboards with variables | FR-026 | Met |
| O4 | Dashboard: request rate, error rate, latency | **Missing** | the console's *Health* page: readiness and queues only | *API overview* dashboard | FR-026 | Met |
| O5 | Fake error found in under a minute | **Missing** | — | Drill (console + script) | FR-027 | Met |

### Final acceptance test

| # | Checklist item | Status | Evidence at the start | Decision | Requirement | Outcome (029) |
|---|---|---|---|---|---|---|
| Final | Random request id → full story in < 60 s | **Missing** | no store | quickstart §7 | SC-001 | See `specs/029-production-observability/quickstart.md` *Recorded results* |

Summary at the start: Met 5, Partly 12, Missing 11, N/A 1 (29 items) + the final test.

### New findings at the start of implementation

| Where | Finding | Resolution |
|---|---|---|
| ~80 call sites (`modules/*`, `shared/*`), e.g. `modules/auth/auth.service.ts:89`, `shared/cache.ts:26` | `error: (err as Error).message` — a raw message can echo submitted values (FR-017) | replaced by `...errorFields(err)`; the architecture scan refuses `.message` passed as a field |
| `shared/clinical-hooks.ts:115` and five siblings, `modules/appointment/appointment.today.ts:64`, `modules/user/user.alerts.ts:87`, `modules/patient/patient.summary.ts:54`, `patient.tooth-history.ts:72` | a whole error object passed as a field | `...errorFields(error)` |
| `modules/document/document.service.ts:158`, `:218`, `shared/images.ts:77` | storage keys (file paths) on log lines (contracts/log-line.md rule 3) | the document / image id only |
| `server.ts:43`, `:75`, `:116`, `modules/dev/dev.routes.ts:40` | interpolated messages | literal messages + fields |
| `modules/audit/audit.service.ts:143` | the whole lost audit entry (minus changes) on the line | action, entity type and id only |
