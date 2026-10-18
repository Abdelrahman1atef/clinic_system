# Research — 029 Production Observability

Phase 0 of `/speckit-plan`. Part A is the **gap audit** (User Story 1, FR-001): every item of the playbook's
production-readiness checklist (`docs/production_logging_playbook_extracted.md` §7) against the code on `master` at
`795843e` (028 merged). Part B records the technical decisions (R1–R16).

Status legend: **Met** (nothing to build), **Partly** (extend), **Missing** (build), **N/A** (out of scope, with reason).

## A. Gap audit

### Structure

| # | Checklist item | Status | Evidence (where / what found) | Decision |
|---|---|---|---|---|
| S1 | One shared logger; no stray `console.*` | **Partly** | `server/src/config/logger.ts` (winston) is used by 138 call sites; one `console.*` left in `src/shared/deployment.ts` (outside `src/cli/`). No test forbids new ones. | Replace it; add an architecture test (FR-016). |
| S2 | JSON output in staging and production | **Met** | `logger.ts` uses `format.json()` when `isProduction`; staging runs `NODE_ENV=production` (`deploy/env.production.example`). Readable `printf` format in development. | Keep. Add `LOG_FORMAT=json|pretty` so a developer can see the production shape locally (R3). |
| S3 | UTC ISO-8601 timestamps with milliseconds | **Partly** | Production: `format.timestamp()` → ISO UTC with ms. Development prints `HH:mm:ss`. Caddy logs Unix-float `ts`. | Caddy log `time_format iso8601` (R8); development pretty keeps short time. |
| S4 | `service`, `env`, `version` on every line | **Missing** | No such fields; `/health` returns no version; images are not stamped with a revision. Error tracking sends `environment` only. | Add `defaultMeta` + `APP_VERSION` build arg (R2). |
| S5 | Request id generated, propagated, returned in `X-Request-ID` | **Partly** | `middleware/request-context.middleware.ts` creates an 8-character Crockford reference, sets `X-Request-Id`, carried by every line (`reference`) and the error envelope. It ignores any upstream id; Caddy neither strips a client-sent header nor logs the reference. Jobs: `runAsOrganization` makes a fresh reference per organisation unit, schedulers per tick are not grouped. | Trusted-proxy acceptance + Caddy strip and log (R4); per-run reference for jobs (R6). Field renamed in the line schema? No — keep `reference` (users read it out) and add `request_id` alias? **Decision**: keep `reference` as the one name (R4). |
| S6 | `user_id` on authenticated lines | **Met** | `setContextActor` from `authenticate`; logger `withContext` adds `user_id`, `organization_id`. | Extend to the platform realm (`operator_id`) and support sessions (`support_session`) (R5). |
| S7 | Stable event names | **Missing** | No `event` field anywhere; messages are free sentences ("Account locked after repeated failed logins"). | Event catalogue + `logEvent()` (R7). |

### Levels

| # | Item | Status | Evidence | Decision |
|---|---|---|---|---|
| L1 | Level from `LOG_LEVEL` | **Met** | `env.LOG_LEVEL` (default `info`) → `createLogger({ level })`. | Keep; validate the value (one of error/warn/info/debug), default `debug` in development (R3). |
| L2 | INFO in production, DEBUG locally | **Partly** | Default `info` everywhere. | Default by `NODE_ENV` (R3). |
| L3 | Global handlers for unhandled exceptions / rejections | **Partly** | `server.ts` handles both; the rejection handler drops the stack; the exception handler `process.exit(1)` may lose the last buffered line. | Log stack in both; flush before exit (R9). |
| L4 | Exceptions logged once, with stack | **Partly** | `error.middleware.ts` logs once at the boundary with stack, but also the **request body, query and cookie/authorization headers** (redacted, still against "no bodies by default"). Stack includes the error message — a Prisma validation error's message embeds the call arguments (patient fields). Several services log `err.message` and rethrow (double logging). | Error fields helper (R10); no body/query/headers (FR-013); scan for log-and-rethrow in touched code. |

### Coverage

| # | Item | Status | Evidence | Decision |
|---|---|---|---|---|
| C1 | Access-log middleware on every route | **Met** | `middleware/access-log.middleware.ts` (method, path without query, status, ms, bytes) mounted before the routers. | Give it `event: http.request`; exclude `/health*` (R11). |
| C2 | External calls with duration and outcome | **Missing** | `shared/channels/{meta-whatsapp,http-sms,smtp-email,post-json}.ts`, `shared/storage.ts` (S3), `modules/channel/channel.graph.ts` (Meta Graph) have no timing lines; only failures surface indirectly (message status). | `timedCall()` wrapper (R12). |
| C3 | Background jobs at start, end, failure | **Partly** | 8 BullMQ workers (`audit`, `billing`, `campaigns`, `communication`, `messages`, `patient-imports`, `trials`, `usage`) each wire their own `logger.warn` on failure; no start/success/duration; schedulers' ticks silent. | One `instrumentWorker()` used by all (R6). |
| C4 | Security and audit events logged | **Partly** | Audit logs (DB, §17) and platform audit (§25 P29) cover writes and platform reads. Operational lines exist only for lock-outs and a few failures; no line for login failure reasons, logout, factor checks, 403 refusals, rate-limit refusals, session reuse, support-session start/end. | Security events in the catalogue (R7) — *operational* signal for alerts; audit tables unchanged. |

### Safety

| # | Item | Status | Evidence | Decision |
|---|---|---|---|---|
| F1 | Redaction for passwords, tokens, cookies, authorization | **Met** (keys) / **Partly** (coverage) | `shared/redact.ts` masks keys matching `pass|token|secret|authorization|cookie|phone|whatsapp|national_id|email|notes|complaint|diagnos|medical|allerg|medication|chronic|body`. Missing: `recipient`, `to`, `subject`, `text`, `html`, `content`, `preview`, `code`, `otp`, `recovery`, `card`, `cvv`, `iban`, names (`first_name`…), `address`, `date_of_birth`, `set-cookie` (matches `cookie` — ok), `api_key`, `credential`. Values are never pattern-scanned (a phone inside a message string passes). | Extend the key list; add value patterns for strings (R13). |
| F2 | No raw request bodies by default | **Partly** | Access log: no body. Error handler: logs `body` (masked) and `query`. | Remove (FR-013). |
| F3 | User input as fields, never concatenated | **Partly** | `shared/channels/log.ts` builds a message with a template literal: `` `[message] ${channel} → ${message.recipient}: ${preview}` `` — **recipient and message text in the message string**, which the key-based redactor never sees. | Message must be a string literal (architecture test); fix `log.ts` (FR-014, FR-015). |
| F4 | Codebase searched for secrets in logging calls | **Partly** | 026 did a manual pass. Found now: `shared/mailer.ts:65` logs `to`, `subject`, **`text`** when SMTP is not configured — the text of a password-reset e-mail (with its token link) reaches the log (reproduced on the dev server 2026-10-18). | Log id, kind, length only; scan test (FR-015, FR-016). |

### Centralisation

| # | Item | Status | Evidence | Decision |
|---|---|---|---|---|
| Z1 | Logs to stdout; a collector ships them | **Partly** | Everything goes to the container's stdout (Docker default `json-file`, **no size cap** in `deploy/compose.yaml`); no collector. Caddy has no `log` directive (access logging off). | Alloy collector; json-file caps; Caddy access log (R14, R8). |
| Z2 | All services and environments in one store | **Missing** | — | Loki single-binary (R14). |
| Z3 | TLS transport and buffering during an outage | **Missing** | — | Internal Docker network; disk buffer = capped json-file logs + indefinite retry (R15). |
| Z4 | Role-restricted access to production logs | **Missing** | — | Grafana behind Caddy allow-list + personal accounts (Clarification 1, R16). |
| Z5 | Optional: OpenTelemetry traces with `trace_id` | **N/A** | Out of scope (spec). | Field `trace_id` reserved in the schema, never filled. |

### Operations

| # | Item | Status | Evidence | Decision |
|---|---|---|---|---|
| O1 | Day-one alerts (errors, 5xx, logs stopped) | **Missing** | — | Grafana alert rules provisioned (contracts/alerts.md). |
| O2 | Retention policy hot / warm / cold | **Missing** (operational) / **Met** (audit) | Audit logs: database, immutable, backed up hourly (026). | Hot 30 d configurable; warm/cold N/A (spec). |
| O3 | Saved searches by request id, errors last hour | **Missing** | — | Provisioned dashboards with variables (R16). |
| O4 | Dashboard: request rate, error rate, latency | **Missing** | Console *Health* page shows readiness and queues, no rates. | Provisioned "API overview" dashboard. |
| O5 | Fake error found in under a minute | **Missing** | — | Drill script + console drill (FR-027). |

### Final acceptance test

| Item | Status | Decision |
|---|---|---|
| Random request id → full story in < 60 s | **Missing** (no store) | quickstart §7; recorded in quickstart results. |

### Summary

Met: 5 (S2, S6, L1, C1, F1 keys). Partly: 12. Missing: 12. N/A: 1. The 026 foundation (one logger, JSON, reference,
user binding, access line, key redaction, error boundary, audit tables) is **not rebuilt**; this feature adds the
schema fields, events, coverage wrappers, the two leak fixes, the scan tests and the operational stack.

## B. Decisions

### R1 — Keep winston; extend, don't replace

- **Decision**: stay on winston 3 (constitution technology table). New code lives in `server/src/shared/log/` (events,
  error fields, timed calls, worker instrumentation) and `config/logger.ts` (formats).
- **Rationale**: 138 call sites, redaction already wired as a winston format; the playbook's Pino example is illustrative.
- **Alternatives**: Pino (faster, but a library switch is out of scope); OpenTelemetry logs SDK (later, with tracing).

### R2 — `service`, `env`, `version` on every line

- **Decision**: `logger.defaultMeta = { service: env.SERVICE_NAME, env: env.APP_ENV, version: env.APP_VERSION }`.
  `SERVICE_NAME` default `api`; `APP_VERSION` from the image: `server/Dockerfile` takes `ARG APP_VERSION=dev` → `ENV
  APP_VERSION`, `deploy/scripts/deploy.sh` and the CI publish job pass `--build-arg APP_VERSION=$(git rev-parse --short=12 HEAD)`.
  Locally `APP_VERSION` falls back to `git rev-parse` at start-up only when unset and in development (never shells out in
  production). `GET /health` adds `version`; error tracking gets `release = APP_VERSION`.
- **Rationale**: ties any line to a commit; no runtime git dependency in images.
- **Alternatives**: `package.json` version (never bumped — useless); reading `.git` at runtime (not in the image).

### R3 — Levels and formats

- **Decision**: `LOG_LEVEL` validated to `error|warn|info|http|debug` (env.ts throws otherwise); default `debug` when
  `NODE_ENV=development`, else `info`. `LOG_FORMAT=json|pretty` (default json outside development). Tests stay silent unless
  `LOG_LEVEL=debug` (unchanged). Debug lines never shipped from production (collector drops `level=debug` — R14).

### R4 — One reference across proxy, API and response

- **Decision**: keep the API-made 8-character Crockford `reference` (read aloud by users; already in every error envelope).
  `requestContext` accepts an incoming `X-Request-Id` **only** when `TRUST_PROXY > 0` *and* it matches
  `^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$`; otherwise it makes its own. Caddy: `request_header -X-Request-Id` on every
  proxied route (a browser can never choose it), `log` with JSON format, and the response header `X-Request-Id` appears in
  the access line (`resp_headers`), copied to a top-level `reference` field with `log_append` so both sides search the same
  field name. The log line field stays `reference` (no second name).
- **Rationale**: one id end to end, user-readable, not spoofable.
- **Alternatives**: Caddy-generated UUID as the reference (36 characters, unreadable over the phone; would replace the
  026 contract); two ids (`request_id` + `reference`) — confusing for support.

### R5 — Actor binding in both realms

- **Decision**: `RequestContext` gains `operatorId` (platform realm, set by `authenticatePlatform`) and the existing
  `supportSession` flag is written as `support_session: true`. The logger adds `operator_id`. Platform lines never carry
  `organization_id` unless the console request targets a clinic (028 already sets it for `/tenants/:id`).

### R6 — Jobs: one instrumentation for all workers

- **Decision**: `instrumentWorker(worker, queue)` in `shared/log/jobs.ts` subscribes to BullMQ `active`, `completed`,
  `failed` and `error` events and writes `job.started` (debug), `job.succeeded` (info), `job.failed` (error when no attempts
  remain, warn with `will_retry: true` otherwise) with `queue`, `job_name`, `job_id`, `attempt`, `ms`, `organization_id` (from
  job data when present). Each processor already runs inside `runWithContext`/`runAsOrganization`; a processor wrapper
  `withJobContext(fn)` gives each job run its own `reference` (and keeps the originating request reference in `origin_reference`
  when the job data carries one). Scheduler ticks (`*:tick`) log `job.succeeded` only when they did work, to keep volume low.
  Per-queue `logger.warn` duplicates are removed.
- **Alternatives**: wrapping each processor by hand (8 copies, drifts); BullMQ telemetry (OpenTelemetry — out of scope).

### R7 — Event catalogue

- **Decision**: `shared/log/events.ts` exports `LOG_EVENTS` (name → level, required fields, description) and
  `logEvent(name, fields, message?)`. Names are dotted `area.object.outcome` (`auth.login.failed`). An architecture test
  scans `server/src` for `logEvent('…'` literals and asserts every used name is in the catalogue and every catalogue entry is
  used; the runbook's event table is generated from the catalogue (test compares). Full list: [contracts/events.md](contracts/events.md).
- **Rationale**: stable names make LogQL alert rules safe from wording changes.

### R8 — Reverse proxy access log

- **Decision**: in `deploy/Caddyfile` a global `log` default and per-site `log` blocks writing JSON to stdout with
  `time_format iso8601`, a `format filter` that (a) replaces the query part of `request>uri` with `?…` via the `regexp`
  filter (patient searches put names in `?q=` — **must never reach a log**), (b) deletes `request>headers` except none needed
  (Caddy already redacts `Cookie`, `Set-Cookie`, `Authorization`, `Proxy-Authorization` unless `log_credentials`), (c) keeps
  `resp_headers>X-Request-Id`; `log_append service web` and `log_append reference {http.response.header.X-Request-Id}`.
  `caddy:2-alpine` is ≥ 2.8 (has `log_append`); pin `caddy:2.10-alpine` (R14 version rule).
- **Rationale**: the proxy line is the only record of requests refused before the API (allow-list, 502).
- **Implementation (2026-10-18, T023)**: verified with `caddy:2.11.7-alpine` against a stub upstream —
  `log_append reference {http.response.header.X-Request-Id}` **is filled at log time** (the line carried the upstream's
  reference), so the direct path is used and Alloy needs no copy step; `request_header -X-Request-Id` removed a
  browser-sent value (the upstream saw none); `request>uri regexp \?.* ?…` turned `/api/v1/patients?q=Sara` into
  `/api/v1/patients?…`. The JSON encoder is set to `time_key timestamp`, `message_key message`, `time_format iso8601`,
  and `request>headers`, `resp_headers` and the empty basic-auth `user_id` are deleted. One `(access_log)` snippet is
  imported by every site (also `logs.caddy`), adding `service`, `env`, `version`, `reference`. Caddy 2.10 is unmaintained
  (last image rebuild 2026-02-11), so the image is `caddy:2.11.7-alpine` instead of the planned `2.10-alpine`.

### R9 — Unhandled errors

- **Decision**: `uncaughtException` → `logEvent('process.crashed', { error fields })`, then wait for the console transport to
  flush (`logger.on('finish')` / `logger.end()` with a 2 s cap) before `process.exit(1)`; `unhandledRejection` →
  `process.unhandled_rejection` with stack (the process keeps running, as today, to avoid turning a stray rejection into an
  outage; the alert on `process.*` catches it).

### R10 — Error fields without echoed data

- **Decision**: `errorFields(err)` returns `{ error_class, error_code?, error_message, stack }` where `error_message` is the
  first line of the message cut to 200 characters and `stack` keeps only the `    at …` frames (the stack's first line repeats
  the message). Prisma errors: class + `code` + `meta.target` field **names** only — never `meta` values, never the
  invocation block (a `PrismaClientValidationError` message embeds the call's arguments, i.e. patient fields). Axios/fetch
  errors: method, host, status, no URL query, no body. Used by the error handler, job failures, outbound calls and process handlers.

### R11 — Access line and noise

- **Decision**: the API access line becomes `event: http.request` with `method`, `route` (Express matched route pattern, e.g.
  `/api/v1/patients/:id`, falls back to path without query), `status`, `ms`, `bytes`, `ip` (client address per `TRUST_PROXY`).
  `/health` and `/health/ready` are not logged by the API (the proxy line covers them and the collector drops them).
  `route` is a pattern so ids stay out of the dashboard's grouping (low cardinality) while the reference finds the request.

### R12 — Outbound calls

- **Decision**: `timedCall(target, operation, fn)` in `shared/log/outbound.ts` logs `outbound.call` with `target`
  (`whatsapp`, `meta_graph`, `sms_gateway`, `smtp`, `s3`, `error_tracking`), `operation`, `outcome` (`ok|error|timeout`), `ms`,
  `status` (HTTP status when one), and error fields on failure — never URL query, body, recipient or file key. Wrapped at:
  `channels/post-json.ts` (WhatsApp + SMS), `channels/smtp-email.ts`, `shared/mailer.ts`, `channel/channel.graph.ts`,
  `shared/storage.ts` S3 methods. Timeout detection: `AbortError`/`ETIMEDOUT`/`ECONNABORTED` → `timeout`. Success at `debug`
  for storage reads (volume), `info` otherwise.

### R13 — Masking: keys and values

- **Decision**: extend `SENSITIVE_KEY` with `recipient|^to$|subject|^text$|^html$|content|preview|^code$|otp|recovery|`
  `hand_?off|card|cvv|iban|api_?key|credential|first_name|last_name|middle_name|full_name|name_ar|patient_name|address|`
  `date_of_birth|dob|birth` (anchored where a bare word would hit harmless keys like `error_code`). Value patterns applied to
  every string leaf and to `message`: e-mail addresses, international phone numbers (≥ 9 digits with optional `+`), Saudi
  national id / iqama (10 digits starting 1 or 2), card numbers (13–19 digits passing Luhn), JWTs (`eyJ…`), long opaque tokens
  in URLs (`token=…`). Replaced by `[redacted:<kind>]`. Truncation stays 500 characters per string; a line is capped at 8 KB.
  The `message` itself must be a literal (architecture test, R7) so patterns are a second line of defence.
- **Patient guard**: an architecture test fails on any `logger.*`/`logEvent` call whose argument object includes a property
  named `patient` or spreads a variable named `patient*`, `req.body`, `body`, `headers`; a runtime test feeds a full patient
  record through the logger and asserts no value survives except `id`.

### R14 — Central stack (owner decision: self-hosted)

- **Decision**: `deploy/compose.observability.yaml`, used together with `compose.yaml` (`docker compose -f compose.yaml -f
  compose.observability.yaml …`): services `loki` (single binary, filesystem storage, TSDB schema v13, compactor retention
  `${LOG_RETENTION_DAYS:-30}d`), `alloy` (reads every container's output through the Docker socket mounted **read-only** with
  `discovery.docker` + `loki.source.docker`, parses JSON, sets labels `service`, `env`, `level` only, drops `/health*` proxy
  lines and API `debug` lines, writes to Loki with `max_backoff_retries = 0` = retry forever), `grafana` (OSS, provisioned
  datasource, dashboards, alert rules, contact point from `GRAFANA_ALERT_EMAILS` + SMTP settings). All three on an internal
  network `observability` (`internal: true`) plus Grafana on the proxy network; Loki and Alloy publish **no** ports. The
  override also mounts `deploy/observability/logs.caddy` into the `web` service (`/etc/caddy/conf.d/`), which the main
  Caddyfile imports with a glob — so the `logs.<domain>` site exists only when the profile is on. Base `compose.yaml` gains
  `x-logging` (`json-file`, `max-size: 50m`, `max-file: 5`) on every service — the on-disk buffer (R15).
- **Versions** (pin exact tags at least two weeks old; verified with `docker pull` in the setup task, recorded in
  `docs/operations/logging.md`): `grafana/loki:3.6.x` (3.6.14, 2026-08-04, security-patched line), `grafana/alloy:v1.17.x`
  or later 1.x stable, `grafana/grafana-oss:12.x` latest patch. Promtail is not used (deprecated, removed in Loki 3.7.3).
- **Pinned (T001, verified with `docker pull` on 2026-10-18; each ≥ 2 weeks old)**:

  | Image | Tag | Released | Note |
  |---|---|---|---|
  | Loki | `grafana/loki:3.6.17` | 2026-09-17 | 3.6.18 (2026-10-15) too new |
  | Alloy | `grafana/alloy:v1.20.1` | 2026-09-28 | v1.21.0 is still a release candidate |
  | Grafana | `grafana/grafana:12.4.12` | 2026-09-29 | `grafana/grafana-oss` stopped receiving tags (last push 2026-06-02, 13.0.2; its 12.x line ends at 12.4.3); `grafana/grafana` is the same OSS edition and current. 12.4.13 (2026-10-13) too new |
  | Caddy (web image) | `caddy:2.11.7-alpine` | 2026-10-03 | see R8 |

- **Grafana provisioning finding**: Grafana 12 does *not* expand `${VAR}` in alert-rule files (contact points are
  expanded); the Grafana entrypoint (`deploy/observability/grafana/entrypoint.sh`) substitutes `${APP_ENV}` and
  `${LOG_DAILY_BUDGET_MB}` in its copy of `rules.yaml`, and leaves out the contact point and policy when
  `GRAFANA_ALERT_EMAILS` is empty.
- **Rationale**: the playbook's starter recommendation; the smallest self-hosted footprint; label-cheap storage fits a
  single pilot server.
- **Alternatives**: OpenSearch/ELK (heavy for one host), Vector as collector (good disk buffers, but one more vendor and
  the Grafana stack ships Alloy), managed Grafana Cloud / Better Stack (rejected by the owner: no third-party processor).

### R15 — Buffering and loss

- **Decision**: the disk buffer is Docker's own capped `json-file` log per container (5 × 50 MB per service ≈ hours of pilot
  traffic) plus Alloy's indefinite retry with back-pressure; Alloy keeps read positions in its data volume, so after a Loki or
  Alloy restart it resumes where it stopped. Loss is possible only if an outage outlasts the rotation (documented, alerted:
  the heartbeat alert fires after 10 minutes of no delivered heartbeat, i.e. long before rotation). Alloy's experimental WAL is
  not used. The application never waits on logging (it writes to stdout).
- **Alternatives**: Alloy `wal` block (experimental), Vector disk buffer (another tool), app-side HTTP transport to Loki
  (couples the app to the store — rejected by FR-019).

### R16 — Access, alerts and saved searches

- **Decision**: Grafana: `GF_SECURITY_ADMIN_PASSWORD__FILE` from a secret file (refuses to start with the default),
  `GF_USERS_ALLOW_SIGN_UP=false`, `GF_AUTH_ANONYMOUS_ENABLED=false`, `GF_USERS_AUTO_ASSIGN_ORG_ROLE=Viewer`,
  `GF_SERVER_ROOT_URL=https://${LOGS_HOST}`, cookie secure; the owner creates personal accounts (runbook). Caddy site
  `{$LOGS_HOST}` matches `remote_ip {$PLATFORM_ALLOWED_IPS}` else 403 — the same list as the console. "Saved searches" are
  provisioned dashboards with variables (Grafana OSS has no shared saved-query library): *Request by reference*, *Errors —
  last hour*, *By clinic*, *By user*, plus *API overview* (request rate, error rate, p50/p95 from `ms` via
  `quantile_over_time`, top `error_class`) and *Jobs & outbound*. Alert rules are Grafana-managed (unified alerting),
  provisioned as files: see [contracts/alerts.md](contracts/alerts.md). Heartbeat and drill lines carry `synthetic: true`
  and every rule and panel filters `synthetic!="true"` except the heartbeat rule.
- **Heartbeat**: `server.ts` writes `app.heartbeat` (info, `synthetic: true`, uptime, queue backlog counts) every 60 s.
- **Drill**: `POST /api/v1/platform/health/log-drill` (platform owner, step-up, platform audit) logs `drill.error` at error
  level with `synthetic: true` and returns `{ reference }`; `scripts/log-drill.ts` calls it (or a development-only route) and
  polls Loki's query API for the reference until found or 60 s — the console's Health page gets a *Run logging drill* button
  that shows the reference. See [contracts/endpoints.md](contracts/endpoints.md).

### Sources consulted (2026-10-18)

- Playbook extraction: `docs/production_logging_playbook_extracted.md` §2–§7, §9.
- Grafana hardening: grafana.com blog "How secure is your Grafana instance"; Grafana auth-proxy docs; IP access control at the proxy.
- IP addresses as personal data in logs: CJEU *Breyer* (C-582/14), GDPR Recital 49 (network security as legitimate interest) — kept only for the hot window.
- Log pipeline canaries: Loki canary docs; "inject a known record and verify it is queryable".
- Alloy `loki.write` reference (retry: `max_backoff_retries = 0` retries forever; WAL block experimental).
- Loki release line 3.6.x / 3.7.x (newreleases.io), Alloy 1.x Docker install docs, Caddy log filters (`query`, `regexp`) and `log_append`.
