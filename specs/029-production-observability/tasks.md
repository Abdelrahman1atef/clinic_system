---
description: "Task list for 029 production observability"
---

# Tasks: Production Observability

**Input**: `specs/029-production-observability/` — plan.md, spec.md (clarifications 2026-10-18), research.md (gap audit A,
decisions R1–R16), data-model.md, contracts/{log-line,events,alerts,endpoints,config}.md, quickstart.md. MVP **v1.23 → v1.24**,
constitution **1.4.2** (PATCH applied during analysis, 2026-10-18).

**Tests**: required (constitution IX); write each story's tests first and see them fail.

**Constraints**:
- One server Jest process at a time: full run `cd server; npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit`
  (folder by folder if memory is tight); single files with `npx jest <path>`. Never run server and client/admin suites together.
- Console strings in `en` + `ar` (`admin/public/locales`); API messages through `req.t()` with `en` + `ar` keys
  (`server/src/config/locales`). Operator infrastructure text (Grafana alerts, dashboards, runbook) is English only (plan,
  Complexity Tracking).
- New platform route goes into `PLATFORM_ROUTES` / `CONTRACT` (`server/tests/platform/routes.fixture.ts`) in the task that
  creates it; platform audit action registered in `server/src/modules/platform-audit/platform-audit.registry.ts`.
- `message` passed to the logger is always a string literal; variable data in fields (contracts/log-line.md rule 2).
- No new npm runtime dependency. Image tags pinned exactly, each at least two weeks old.
- Use Write/Edit for code (not shell heredocs). Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- GitHub CI is disabled (owner to-do): run lint, typecheck, build and tests locally before every push.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US7 from spec.md

---

## Phase 1: Setup

- [X] T001 Verify and pin the infrastructure image tags (each ≥ 2 weeks old): `grafana/loki` 3.6.x (3.6.14 or newer patch),
  `grafana/alloy` 1.x stable, `grafana/grafana-oss` 12.x latest patch, `caddy` 2.10-alpine — `docker pull` each, record tag and
  release date in `specs/029-production-observability/research.md` R14 and use them in T040–T043.
- [X] T002 Settings in `server/src/config/env.ts`: `SERVICE_NAME` (default `api`, `[a-z][a-z0-9-]{1,30}`), `APP_VERSION` (≤ 40
  chars; default `dev`; in development only, when unset, fill once from `git rev-parse --short=12 HEAD`, ignoring failure),
  `LOG_FORMAT` (`json|pretty`, default `pretty` in development else `json`), `LOG_LEVEL` validated to
  `error|warn|info|http|debug` with default `debug` in development else `info` (refuse to start on another value); tests in
  `server/tests/config/env.test.ts`. Examples: `server/.env.example`, `deploy/env.production.example` (contracts/config.md).
- [X] T003 [P] Skeleton folder `server/src/shared/log/` (`index.ts` re-exports) and test folder conventions note in
  `server/tests/observability/README.md` (which file covers which FR).

---

## Phase 2: Foundational (blocks every story)

- [X] T004 Tests first: `server/tests/observability/schema.test.ts` — a captured logger line (in-memory transport) has
  `timestamp` (ISO UTC with ms), `level`, `message`, `service`, `env`, `version`; inside a request context it carries
  `reference`, `user_id`, `organization_id`; in a platform request `operator_id`; in a support session `support_session: true`;
  string leaves cut at 500 characters; a line over 8 KB is cut with `truncated: true`.
- [X] T005 `server/src/config/logger.ts`: `defaultMeta: { service, env: APP_ENV, version: APP_VERSION }`; `LOG_FORMAT` picks
  JSON or pretty (same fields); `withContext` adds `operator_id`, `support_session`; size cap format (8 KB) after redaction;
  keep silence under tests unless `LOG_LEVEL=debug`; export a test helper to attach a capture transport
  (`server/tests/setup/log-capture.ts`).
- [X] T006 `server/src/shared/request-context.ts`: `operatorId` and `originReference` on `RequestContext`; `setContextOperator(id)`;
  `runAsOrganization` keeps `operatorId`; `server/src/middleware/platform-auth.middleware.ts` calls `setContextOperator` after
  verifying the platform token.
- [X] T007 Tests first: `server/tests/observability/events.test.ts` — `logEvent` writes `event` + required fields + default level;
  unknown name throws in development/test; catalogue entries all have level, fields, description.
- [X] T008 `server/src/shared/log/events.ts`: `LOG_EVENTS` typed const map exactly as contracts/events.md (name, level, fields,
  description, alert) and `logEvent(name, fields, message?)` (message defaults to the catalogue description; never interpolated).
- [X] T009 Tests first: `server/tests/observability/error-fields.test.ts` — `errorFields(err)` returns `error_class`,
  `error_code?`, `error_message` = first message line ≤ 200 chars, `stack` = only `    at ` frames; a
  `PrismaClientValidationError` whose message embeds `first_name: "Sara"` yields no `Sara` anywhere; a
  `PrismaClientKnownRequestError` P2002 yields `error_code: P2002` and `target` field **names** only; an axios-style error yields
  method, host, status — no query, no body.
- [X] T010 `server/src/shared/log/error-fields.ts` implementing T009.

**Checkpoint**: one schema, one event function, one error shape — every story builds on them.

---

## Phase 3: User Story 1 — Recorded gap audit (P1) 🎯 MVP part 1

**Goal**: every playbook checklist item has status, evidence and decision. **Independent test**: open the audit; every item
appears once with a status and links to a requirement.

- [X] T011 [US1] Re-verify research.md Part A against the code at the start of implementation (statuses still true; add any
  new finding with file:line); copy the final table into `docs/operations/logging.md` as *Appendix — Gap audit (2026-10-18)*.
- [X] T012 [P] [US1] `server/tests/observability/audit-coverage.test.ts`: parses the appendix table and fails when a playbook
  checklist item (fixed list of 31 items + the final test) is missing or has no status.

---

## Phase 4: User Story 2 — Every log line is complete and traceable (P1) 🎯 MVP part 2

**Goal**: same reference on proxy line, API lines and response; version/env/service everywhere; levels by setting; crashes
logged once. **Independent test**: quickstart §2.

### Tests (write first)

- [X] T013 [P] [US2] `server/tests/observability/reference.test.ts` (extend the 026 file): with `TRUST_PROXY=0` an incoming
  `X-Request-Id` is ignored; with `TRUST_PROXY=1` a value matching `^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$` is reused (header +
  lines + error envelope) and `BAD\nVALUE`, a 65-char value and an empty value are replaced by a fresh reference.
- [X] T014 [P] [US2] `server/tests/observability/access-line.test.ts`: one `http.request` line per request with `method`,
  `route` (Express pattern, e.g. `/api/v1/patients/:id`), `status`, `ms`, `bytes`, `ip`; `/health` and `/health/ready` write no
  API line; a 500 writes exactly one `http.error` line (no `body`, `query`, `headers` keys) and the access line.
- [X] T015 [P] [US2] `server/tests/observability/process-handlers.test.ts`: the exported handlers log `process.crashed` /
  `process.unhandled_rejection` once with stack frames and error fields; the crash handler calls exit only after the flush
  promise (mock exit) with a 2 s cap.
- [X] T016 [P] [US2] `server/tests/observability/health-version.test.ts`: `GET /health` includes `version` equal to `APP_VERSION`.

### Server

- [X] T017 [US2] `server/src/middleware/request-context.middleware.ts`: trusted incoming reference rule (contracts/endpoints.md).
- [X] T018 [US2] `server/src/middleware/access-log.middleware.ts`: `logEvent('http.request', …)` with route pattern
  (`req.route?.path` joined with `req.baseUrl`, falls back to path without query), `ip` from `shared/request-meta` `clientIp`,
  skip `/health*`.
- [X] T019 [US2] `server/src/middleware/error.middleware.ts`: replace the 026 line with `logEvent('http.error', { method, route,
  status: 500, ...errorFields(err) })`; remove `body`, `query`, `headers` (FR-013); error tracking gets the same reference.
- [X] T020 [US2] `server/src/server.ts`: move the two process handlers into `server/src/shared/log/process.ts`
  (`onUncaughtException`, `onUnhandledRejection`, flush-then-exit with 2 s cap); log `process.started` after listen and
  `process.stopping` in graceful shutdown.
- [X] T021 [P] [US2] `server/src/app.ts` `/health` adds `version`; `server/src/shared/error-tracking.ts` sets `release:
  env.APP_VERSION`; `server/src/shared/deployment.ts` replaces its `console.*` with the logger.
- [X] T022 [P] [US2] Build stamping: `server/Dockerfile` and `deploy/web.Dockerfile` `ARG APP_VERSION=dev` → `ENV APP_VERSION`;
  `deploy/compose.yaml` passes `APP_VERSION` build args; `deploy/scripts/deploy.sh` exports `APP_VERSION=$(git rev-parse
  --short=12 HEAD)`; `.github/workflows/ci.yml` publish job passes the build arg (workflow stays disabled).
- [X] T023 [US2] `deploy/Caddyfile`: `request_header -X-Request-Id` in every `reverse_proxy` handle; a `log` block per site
  (JSON to stdout, `time_format iso8601`), `format filter` replacing `request>uri` query with `?…` (`regexp \?.* ?…`) and deleting
  `request>headers`; `log_append service web` and `log_append reference {http.response.header.X-Request-Id}` — verify with the
  pinned Caddy that the response-header placeholder is filled at log time; if it is not, keep `resp_headers>X-Request-Id` in the
  line and have Alloy (T042) copy it to `reference`, and record which path was used in research R8; `import
  /etc/caddy/conf.d/*.caddy` (empty dir in the image); pin `caddy:2.10-alpine` (T001) in `deploy/web.Dockerfile`.
- [X] T024 [P] [US2] `server/tests/architecture/caddy-logging.test.ts`: parses `deploy/Caddyfile` and fails if any site lacks a
  `log` block with the query filter, or any `reverse_proxy` lacks `request_header -X-Request-Id`.

**Checkpoint**: quickstart §2 passes locally.

---

## Phase 5: User Story 4 — Logs never carry secrets or patient data (P1)

**Goal**: masking by key and value, no bodies, literal messages, patient guard, the two leaks fixed. **Independent test**: the
safety suite and quickstart §3. (Placed before US3 so every new event is born safe.)

### Tests (write first)

- [X] T025 [P] [US4] `server/tests/observability/masking.test.ts` (extends 026 `redact.test.ts` cases): every key of research R13
  (any case, any depth) → `[redacted]`; value patterns → `[redacted:email|phone|national_id|card|jwt]`, URL token parameter →
  `=[redacted]`; uuids and ordinary counts untouched; Luhn-failing 16-digit numbers untouched; `message` strings are scanned.
- [X] T026 [P] [US4] `server/tests/observability/patient-guard.test.ts`: a full patient record (all §7 fields incl. Arabic names,
  phones, national id, allergies, notes) passed through the logger leaves only `id`; a message sent with the `log` channel
  driver writes `message_id`, `channel`, `length` only; `sendMail` without SMTP writes `mail.not_configured` with `kind` and
  `length` only — no address, subject, text or link (reproduces the 2026-10-18 reset-link leak).
- [X] T027 [P] [US4] `server/tests/architecture/logging.test.ts`: scans `server/src` (excluding `src/cli/`): no `console.*`; every
  `logger.<level>(` first argument is a plain string literal (no template literal, no `+`); no logger/`logEvent` argument object
  contains `body`, `req.body`, `headers`, `req.headers`, `query`, or a key/spread named `patient`/`patient*` other than
  `patient_id`; every `logEvent('<name>'` name exists in `LOG_EVENTS` and every catalogue name is used somewhere.
- [X] T028 [P] [US4] `server/tests/observability/injection.test.ts`: a field value with `\n{"level":"error"}` and control characters
  produces exactly one JSON line whose field holds the escaped value.

### Server

- [X] T029 [US4] `server/src/shared/redact.ts`: extended key list (R13, anchored words), value-pattern pass on string leaves,
  Luhn check, `[redacted:<kind>]` markers; keep `stripQuery`; apply the pattern pass to `message` in `config/logger.ts`.
- [X] T030 [US4] `server/src/shared/channels/log.ts`: write the catalogue event `outbound.call` (`target: <channel>`,
  `operation: 'send'`, `outcome: 'ok'`, `ms: 0`) with the optional fields `message_id` and `length` (contracts/events.md) —
  never the recipient or the text (FR-015).
- [X] T031 [US4] `server/src/shared/mailer.ts`: the not-configured fallback logs `logEvent('mail.not_configured', { kind,
  length })` where `kind` is the mail's template key (add a `kind` to every `sendMail` caller: reset, invite, factor-reset,
  limit notices, trial notices, alerts) — never `to`, `subject`, `text`, `html`.
- [X] T032 [US4] Fix every call site the T027 scan flags (expected: `channels/log.ts`, `mailer.ts`, template-literal messages in
  `modules/*`); convert interpolated messages to literal + fields.
- [X] T033 [P] [US4] Development dev-server check: `server/tests/observability/dev-output.test.ts` runs a forgot-password and a
  `log`-driver message through the app with `LOG_FORMAT=json` captured and asserts no `@`, no `+966`, no `reset-password?token`.

**Checkpoint**: safety suite green; quickstart §3 passes.

---

## Phase 6: User Story 3 — Background work, outbound calls and security events (P2)

**Goal**: jobs, outbound calls and security events as named events. **Independent test**: quickstart §5 inputs produce the
events; nothing sensitive.

### Tests (write first)

- [X] T034 [P] [US3] `server/tests/observability/jobs.test.ts`: a real BullMQ worker (test Redis) wrapped by
  `instrumentWorker` emits `job.started` (debug), `job.succeeded` with `ms`, and on a failing job `job.failed` warn with
  `will_retry: true` then error with `will_retry: false` on the last attempt; each run's lines share one `reference`; a job whose
  data has `origin_reference` carries it; `organization_id` from job data.
- [X] T035 [P] [US3] `server/tests/observability/outbound.test.ts`: `timedCall` logs `outbound.call` ok/error/timeout with
  `target`, `operation`, `ms`, `status`; abort/ETIMEDOUT → `timeout`; no URL query, body, recipient or key in the line.
- [X] T036 [P] [US3] `server/tests/observability/security-events.test.ts`: clinic and platform sign-in failure reasons
  (`unknown_account`, `wrong_password`, `locked`, `factor_failed`), success with `method`, logout, refresh reuse, factor change,
  password reset, 403 refusal (`access.denied` with `reason` for permission / module_not_entitled / feature_not_entitled /
  tenant_status / support_session / platform_forbidden / step_up), 429 (`rate_limit.hit` with `bucket`), role change, support
  session start/end, platform write (`platform.action`) — and the typed e-mail/password never appear.

### Server

- [X] T037 [US3] `server/src/shared/log/jobs.ts`: `instrumentWorker(worker, queue)` and `withJobContext(processor)` (R6); apply to
  all eight workers — `server/src/modules/{audit/audit,billing/billing,campaign/campaign,communication/communication,
  message/message,patient-import/patient-import,trial/trial,usage/usage}.queue.ts` — and delete their per-queue duplicate
  failure warnings; queue `error` events → `queue.unavailable`; message worker failure → `message.dispatch.failed`
  (`message_id`, `channel`, `will_retry`, no content). Producers: every `queue.add(...)` call site made during a request
  (message send, campaign start, patient-import apply, audit enqueue) adds `origin_reference: currentContext()?.requestId`
  to the job data (one helper `withOrigin(data)` in `shared/log/jobs.ts`); T034 asserts it end to end.
- [X] T038 [US3] `server/src/shared/log/outbound.ts` `timedCall(target, operation, fn)` (R12) and wrap:
  `server/src/shared/channels/post-json.ts` (`whatsapp`, `sms_gateway`), `server/src/shared/channels/smtp-email.ts` and
  `server/src/shared/mailer.ts` (`smtp`), `server/src/modules/channel/channel.graph.ts` (`meta_graph`),
  `server/src/shared/storage.ts` S3 methods (`s3`; reads at debug), `server/src/shared/error-tracking.ts` send (`error_tracking`).
- [X] T039 [US3] Security events: `server/src/modules/auth/auth.service.ts`, `server/src/modules/mfa/mfa.service.ts`,
  `server/src/modules/platform-auth/platform-auth.service.ts` (`auth.*`); `server/src/utils/response.ts` `errorResponse` emits
  `access.denied` once for every 403 with `reason` mapped from the message key (one place covers role, feature, tenant-status,
  support-session, platform-role and step-up refusals); `server/src/middleware/rate-limit.middleware.ts` (`rate_limit.hit`);
  `server/src/modules/role/role.service.ts` + user role assignment in `server/src/modules/user/user.service.ts`
  (`role.changed`); `server/src/modules/support-access/support-access.service.ts` and
  `server/src/modules/platform-support/platform-support.service.ts` (`support_session.started/ended`);
  `server/src/middleware/platform-audit.middleware.ts` (`platform.action` on writes only);
  `server/src/modules/client-error/client-error.service.ts` (`client.error`).

**Checkpoint**: quickstart §5 inputs produce the expected events locally.

---

## Phase 7: User Story 5 — All logs in one searchable place (P1)

**Goal**: optional self-hosted stack; one search screen; buffered through outages; allow-list + personal accounts.
**Independent test**: quickstart §4.

- [X] T040 [US5] `deploy/compose.yaml`: `x-logging` anchor (`driver: json-file`, `max-size: ${LOG_MAX_SIZE:-50m}`, `max-file:
  ${LOG_MAX_FILE:-5}`) on every service; empty `/etc/caddy/conf.d` in the web image.
- [X] T041 [US5] `deploy/observability/loki.yaml`: single binary, filesystem storage, TSDB schema v13, compactor
  `retention_enabled: true`, `limits_config.retention_period: ${LOG_RETENTION_DAYS:-30}d` (7–90: `deploy/scripts/deploy.sh`
  refuses to start the profile with a value outside the range; T045 checks the guard exists), auth disabled
  (internal network only), `reject_old_samples_max_age` 1 week.
- [X] T042 [US5] `deploy/observability/alloy.alloy`: `discovery.docker` (socket read-only) + `loki.source.docker`; `loki.process`
  JSON stage, labels `service`, `env`, `level` only (from the line; `container` for infrastructure without them); drop
  `/health*` proxy lines, static-file proxy lines (`request>uri` under `/assets/`, fonts) and `level=debug` from `env=production`;
  `loki.write` to `http://loki:3100` with `max_backoff_retries = 0`; positions in the `alloy-data` volume.
- [X] T043 [US5] `deploy/compose.observability.yaml`: services `loki`, `alloy`, `grafana` with pinned tags (T001), volumes
  (`loki-data`, `alloy-data`, `grafana-data`), network `observability` (`internal: true`) + Grafana also on the proxy network,
  no published ports; Grafana env `GF_SECURITY_ADMIN_PASSWORD__FILE=/run/secrets/grafana_admin_password` (secret from
  `${GRAFANA_ADMIN_PASSWORD_FILE}`), `GF_USERS_ALLOW_SIGN_UP=false`, `GF_AUTH_ANONYMOUS_ENABLED=false`,
  `GF_USERS_AUTO_ASSIGN_ORG_ROLE=Viewer`, `GF_SERVER_ROOT_URL=https://${LOGS_HOST}`, `GF_SECURITY_COOKIE_SECURE=true`, SMTP from
  `SMTP_*`; mounts `deploy/observability/logs.caddy` into `web:/etc/caddy/conf.d/logs.caddy`.
- [X] T044 [US5] `deploy/observability/logs.caddy`: site `{$LOGS_HOST}` — `@allowed remote_ip {$PLATFORM_ALLOWED_IPS}` →
  `reverse_proxy grafana:3000`, else `respond 403`; same `log` block and filters as T023.
- [X] T045 [P] [US5] `server/tests/architecture/observability-stack.test.ts`: parses the compose files and fails if Loki or Alloy
  publish a port, the Docker socket is mounted writable, Grafana lacks the anonymous/sign-up settings or uses a plain admin
  password variable, an image tag is floating (`latest`, major-only), or a service lacks the json-file caps.
- [X] T046 [US5] Local run of the stack (quickstart §4) on Docker Desktop; outage test (stop Loki 10 minutes, 50 requests, all
  found); non-allowed address → 403; record results in `specs/029-production-observability/quickstart.md`.

---

## Phase 8: User Story 6 — Alerts, dashboard, saved searches, retention (P2)

**Goal**: day-one alerts to the owner's channel; dashboards as saved searches; heartbeat. **Independent test**: quickstart §5.

- [X] T047 [P] [US6] Tests first: `server/tests/observability/heartbeat.test.ts` — `startHeartbeat()` writes `app.heartbeat`
  (`synthetic: true`, `uptime_s`, `queues`) every interval (fake timers), stops on `stopHeartbeat()`.
- [X] T048 [US6] `server/src/shared/log/heartbeat.ts` (60 s, queue backlog via `shared/queue.ts` `queueCounts`, failure-tolerant);
  start after listen and stop in graceful shutdown in `server/src/server.ts`.
- [X] T049 [US6] `deploy/observability/grafana/provisioning/datasources/loki.yaml` and
  `deploy/observability/grafana/provisioning/dashboards/dashboards.yaml` (folder *Clinic platform*, editable: false).
- [X] T050 [US6] Dashboards `deploy/observability/grafana/dashboards/`: `api-overview.json` (request rate, error rate, p50/p95 from
  `ms`, top `error_class`, "no alert channel configured" text panel driven by a variable), `request-by-reference.json`
  (`reference` textbox → all lines ordered, any service), `errors-last-hour.json`, `by-clinic.json` (`organization_id`),
  `by-user.json` (`user_id`), `jobs-outbound.json`, `security.json` — every query filters `synthetic!="true"`.
- [X] T051 [US6] Alert rules `deploy/observability/grafana/provisioning/alerting/rules.yaml` exactly per contracts/alerts.md
  (7 rules, thresholds, `for`, severity labels, summary + `runbook_url` + dashboard link, no personal data);
  `contact-points.yaml` (`owner-email` from `GRAFANA_ALERT_EMAILS`, omitted when empty) and `policies.yaml`.
- [X] T052 [P] [US6] `server/tests/architecture/alert-rules.test.ts`: parses `rules.yaml` and asserts the seven uids, their
  thresholds and windows match contracts/alerts.md, every non-heartbeat query filters `synthetic`, and every rule has a
  `runbook_url` whose anchor exists in `docs/operations/logging.md`.
- [X] T053 [US6] Alert drill (quickstart §5) on the local stack with a test SMTP sink (MailHog-style container only in the drill,
  not committed to compose) — record which alerts fired and when. **Done 2026-10-18** (quickstart.md "Recorded results" and
  "Notes — second drill"): morning — obs-signin-burst, obs-logs-stopped (12.8 min, before the `group_interval` fix),
  obs-error-spike; evening, fresh stack on rebuilt images — obs-error-spike via `log-drill.js --errors 60`, obs-process-crash,
  obs-volume-budget, obs-dependency-failing (after finding that a 3-second one-off container is not collected — runbook note)
  and the obs-logs-stopped re-drill at 11 min 30 s. All seven rules have fired and e-mailed. Fixed: the dependency alert's
  summary template (`[no value]` for absent labels).

---

## Phase 9: User Story 7 — Proven in under 60 seconds, documented (P2)

**Goal**: production drill, CLI drill, runbook, spec amendments. **Independent test**: quickstart §6–§7.

### Tests (write first)

- [X] T054 [P] [US7] `server/tests/observability/drill.test.ts`: `POST /api/v1/platform/health/log-drill` — platform owner with
  step-up → 200 `{ reference }` and one `drill.error` line (`synthetic: true`, `requested_by`); without step-up → 403
  `step_up_required`; support / finance / viewer → 403; clinic token → refused (realm); sixth call in 10 minutes → 429; platform
  audit entry `health.log_drill`.
- [X] T055 [P] [US7] `admin/src/test/Health.test.tsx`: *Run logging drill* visible only to the platform owner, opens step-up,
  shows the returned reference with copy; `en` and `ar` keys present.

### Implementation

- [X] T056 [US7] `server/src/config/platform-permissions.ts`: `health:drill` granted to `platform_owner` only;
  `server/src/modules/platform-health/platform-health.{routes,controller,service,validator}.ts`: the drill route (platform chain,
  `requireStepUp`, `rateLimit({ bucket: 'log-drill', limit: 5, windowSeconds: 600, key: operator })`); platform audit registry
  `health.log_drill`; `server/tests/platform/routes.fixture.ts` row; locale keys `en`/`ar` for any new message.
- [X] T057 [US7] `admin/src/pages/Health.tsx` + `admin/src/api/operations.ts` (the console's health API helpers) + `admin/public/locales/{en,ar}/translation.json`:
  the button, step-up dialog reuse, reference display with copy.
- [X] T058 [US7] `server/src/cli/log-drill.ts` (+ `server/scripts/log-drill.ts` tsx wrapper): calls the platform drill with
  `LOG_DRILL_TOKEN`, or writes `drill.error` itself only in development/staging; `--errors <n>` writes n non-synthetic test errors
  (development/staging only) for the spike drill; polls `LOKI_QUERY_URL` up to 60 s; exit codes; test
  `server/tests/cli/log-drill.test.ts` (refuses production without token; Loki query mocked).
- [X] T059 [US7] Runbook `docs/operations/logging.md`: line schema, event table (generated section checked by T027's catalogue
  test or a doc test), settings, local start of the stack, masking list, searching by reference, each alert (`#alert-<uid>`
  anchors) with meaning and first response, retention, access management (creating personal Grafana accounts, rotating the admin
  password), the IP-address note (Clarification 2), the buffering/loss guard, the gap audit appendix (T011).
- [X] T060 [P] [US7] Links and steps: `docs/operations/deployment.md` (starting with the observability override, secrets),
  `docs/operations/incident-response.md` (find a reference, which dashboard), `docs/operations/go-live-checklist.md` (alerts
  tested, drill run, retention set).
- [X] T061 [US7] MVP spec v1.24 in `docs/mvp-specification-v1.md`: header version line; §3 Deployment & Operations (O3/O4 schema
  fields, event names, collector, stack optional); §17 rule 10 (operational logs vs audit logs: purpose, readers, content limits,
  retention); §22 reliability acceptance (60-second test, alert drill, store-outage test); App. B rows from contracts/config.md;
  §25 P27 note (log drill, `health:drill`).
- [X] T062 [P] [US7] Propagate constitution 1.4.2 (applied during analysis: the public site is feature **030**, was "029";
  while GitHub CI is disabled by the owner the O10 checks run locally and are recorded in `quickstart.md` before a merge) to
  `specs/README.md` (backlog rows and prompts that say 029 for the public site), `phases.md` (public site item) and the
  `docs/saas-docs` index if it names 029 for the public site. Verified 2026-10-18: `specs/README.md` row 60 already reads
  "029 | production-observability"; the roadmap offset note (2026-10-12) already documents `docs/saas-docs`'s own
  internal numbering (one lower from 028 on) — no stale references found there.

---

## Phase 10: Polish & cross-cutting

- [X] T063 Full verification — the CI O10 checks run locally while the owner keeps GitHub CI disabled: server suite (folder by
  folder if memory requires), admin tests, client tests only if touched (none expected), lint + typecheck + build for server
  and admin, migration-safety script; record results in `quickstart.md`. SC-003 sweep: run `tests/observability`,
  `tests/auth`, `tests/mfa`, `tests/communication` and `tests/platform` with `LOG_LEVEL=debug` and the capture transport writing
  to a file, then pattern-scan that file (e-mail, phone, national id, card, JWT, `reset-password?token`, patient names from the
  fixtures) — zero hits. **Done 2026-10-18**: server suite one Jest process per folder (`platform` per file — a single
  process over several folders stalls silently on this machine, as 028 also found): all 362 suites, 6 532 passed, 0
  failed, 10 skipped (S3/MinIO-only and the segmentation perf suite); two stale tests fixed on the way
  (`tests/communication/channels.test.ts` still asserted the log driver's old recipient-and-preview line and an e-mail
  without `kind`); `tests/platform/perf.test.ts`'s 50 ms `/auth/status` p95 missed by 0.08 ms once under load and passed
  on two re-runs (42–45 ms). Admin Vitest 216/216; oxlint exit 0 (pre-existing warnings only); `tsc` clean and builds
  green for server and admin; `check-migration-safety` — no new migrations. Client untouched by 029 (no run needed).
  SC-003: 2 147 debug-level lines from observability/auth/mfa/communication and four platform files — zero hits.
- [X] T064 Performance: `scripts/perf-timing.ts` against the pilot-plus dataset with the new logging (`CACHE_BYPASS=true`) — every
  D14 p95 within budget; record next to 028's numbers in `quickstart.md`. **Done 2026-10-18**: built API as `clinic_app`
  (RLS on), JSON access lines written to a file for every request, the 026 pilot-plus dataset on the dev database — every
  read within budget (worst: audit-logs p95 217 ms of 500); table in `quickstart.md`.
- [X] T065 Quickstart walk §2–§7 incl. the 60-second test ten times; record timings. **Done 2026-10-18**: §2/§3 live on the dev
  server (Chrome extension, local browser); §4 store-outage test and access checks (morning staging run); §5 all seven
  alerts (T053); §6 the console drill button on the dev server and the CLI drill against Loki on staging (`found in` 12, 12,
  14 s); §7 ten real references looked up with the *Request by reference* query through Grafana as a Viewer — 27–116 ms,
  every line with user, clinic, duration and status. Not done: the same ten look-ups clicked through in the Grafana screen —
  only a remote browser was connected to the extension (owner item in `docs/status-report.md`).
- [X] T066 Roadmap and hand-off: tick Phase 8b in `phases.md`; `docs/status-report.md` 029 section (built, verified, owner must:
  create Grafana accounts, set `GRAFANA_ALERT_EMAILS`, run the production drill, re-enable CI); `specs/README.md` row → done;
  `CLAUDE.md` structure notes for `shared/log/`, `deploy/observability/`, the drill CLI; `docs/todo-later.md` items.
- [X] T067 Commit, merge `029-production-observability` into `master` with `--no-ff`, push `master` and the branch (CLAUDE.md
  rule) — only after T063's recorded local checks are green (constitution 1.4.2), or the owner has re-enabled CI and it is
  green on the branch.

---

## Dependencies & order

- Setup (T001–T003) → Foundational (T004–T010) → stories.
- **US1** (T011–T012) needs only research.md; can run any time after Foundational.
- **US2** (T013–T024) needs Foundational.
- **US4** (T025–T033) needs Foundational; runs before US3 so new events are written against the final masking and scans.
- **US3** (T034–T039) needs US2 (access line, error fields) and US4 (scans).
- **US5** (T040–T046) needs US2 (Caddy log, json lines); independent of US3/US4 for the stack itself.
- **US6** (T047–T053) needs US3 (events used by rules) and US5 (stack).
- **US7** (T054–T062) needs US5 for the store query; the drill route itself only needs Foundational.
- Polish (T063–T067) last.

Priority note: US3 and US6/US7 are P2 in the spec; US3 is built before US5 (P1) only because its events feed US6 and must pass
US4's scans — US5 can be built in parallel by a second person.

## Parallel examples

- Foundational: T004, T007, T009 (three test files) together; then T005/T006, T008, T010.
- US2: T013–T016 together; T021, T022, T024 alongside T017–T020.
- US4: T025–T028 together; T033 after T029–T032.
- US3: T034–T036 together.
- US5: T041, T042, T044 together; T045 alongside.
- US6: T049–T051 together after T048; T052 alongside.
- US7: T054, T055 together; T060, T062 alongside T059/T061.

## Implementation strategy

1. **MVP** = Setup + Foundational + US1 + US2 + US4: complete, safe, traceable lines (the audit's biggest gaps and both leaks)
   — shippable on its own (logs still per container).
2. **+ US5**: central store — the 60-second goal becomes reachable.
3. **+ US3 + US6**: coverage and alerts — early warning.
4. **+ US7**: drill, runbook, spec amendments — definition of done.
