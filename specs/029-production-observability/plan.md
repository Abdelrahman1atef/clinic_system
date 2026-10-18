# Implementation Plan: Production Observability

**Branch**: `029-production-observability` | **Date**: 2026-10-18 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/029-production-observability/spec.md`

## Summary

Close the logging gaps left after 026 and give operators one place to find any request's story in under 60 seconds and to
be alerted before a clinic calls. Research Part A (the gap audit) shows 026's foundation is sound — one winston logger, JSON
in production, the 8-character request reference on every line and in every error envelope, user/clinic binding, an access
line, key-based redaction, one error boundary, immutable audit tables — and is **kept**. This feature adds: `service` / `env`
/ `version` on every line; a published event catalogue (`auth.login.failed`, `job.failed`, `outbound.call`, …) used through
`logEvent`; one instrumentation for the eight BullMQ workers and one wrapper for outbound calls (WhatsApp, Meta Graph, SMS,
SMTP, S3); security events; error fields that never echo submitted data; value-pattern masking and scan tests that fail the
build on bodies, headers, patient fields or interpolated messages; fixes for two real leaks (the development message driver
logs recipient and text; the "SMTP not configured" fallback logs a reset e-mail's text); a Caddy access log that carries the
same reference and strips query values; and an optional self-hosted Grafana Loki + Alloy + Grafana stack
(`deploy/compose.observability.yaml`) with day-one alerts, a heartbeat, provisioned dashboards used as saved searches, 30-day
retention and an owner-only production log drill.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 24 (server), React 19 / Vite (admin console); Caddyfile; Grafana Alloy
configuration language; YAML/JSON provisioning.

**Primary Dependencies**: existing — winston 3, Express 5, BullMQ, ioredis, Prisma 5, `@aws-sdk/client-s3`, nodemailer, Caddy 2
(web image). New **infrastructure images only** (no new npm runtime dependency): `grafana/loki` 3.6.x, `grafana/alloy` 1.x,
`grafana/grafana-oss` 12.x — exact tags ≥ 2 weeks old pinned in the setup task.

**Storage**: none in the application database. Loki filesystem storage (TSDB schema v13) in a Docker volume; Grafana SQLite in
a volume; Alloy positions in a volume.

**Testing**: Jest 30 + Supertest (server, new folder `tests/observability/`, architecture tests extended, platform matrix/audit
fixtures); Vitest + RTL (admin `Health` page); a compose-level drill script and quickstart walk for the stack.

**Target Platform**: Linux containers (single-server Compose topology, 026); development on Windows with Docker Desktop.

**Project Type**: web service + operator console + deployment configuration.

**Performance Goals**: no measurable change to D14 p95 budgets (SC-007); a line searchable within 60 s of being written
(SC-001); alert delivery within window + 2 min (SC-004).

**Constraints**: the application never waits on logging (stdout only); labels only `service`, `env`, `level`; no patient data
or secrets in any line; Loki/Alloy not reachable from outside the internal network; Grafana only via Caddy on the operator
allow-list; the stack is optional and leaves the base deployment unchanged when off.

**Scale/Scope**: pilot — one server, a few clinics, low thousands of requests per day; ~30 event names; 7 alert rules;
7 dashboards; ~25 server files touched, 1 console page, deployment files.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- [x] **Spec §§ cited (I)** — amends MVP §17 (operational logs vs audit logs, rule 10), §22 (reliability acceptance: the 60-second
      test and the alert drill), §3 *Deployment & Operations* O3/O4 (schema fields, event names, collector), App. B (settings);
      MVP v1.24. No entity, state machine or §20 change; one platform route (§25 P27 health) with its matrix row.
- [x] **`phases.md` items (II)** — Phase 8b, all five items.
- [x] **Bilingual (III)** — the console drill button and its messages in `en` and `ar`; API refusal messages through `req.t()`
      with `en`/`ar` keys. **Justified exception** (Complexity Tracking): Grafana alert texts, dashboard titles and the
      operations runbook are English only — operator infrastructure outside the three apps, not product UI.
- [x] **Design system (IV)** — the console button uses `@clinic/ui` `Button`, step-up dialog and toast already in the console.
- [x] **One envelope (V)** — the drill answers through `successResponse`; `/health` unchanged except a field.
- [x] **Layered backend (VI)** — drill: route → controller → service (no repository: it writes only to the logger, like 026's
      client-error module); validator on the route (empty body); no migration; enums: event names as a typed const map.
- [x] **Security (VII)** — drill behind the platform chain, `health:drill` owner-only, step-up, platform audit; logs carry no
      passwords, tokens, cookies, bodies, national ids, phones, e-mails or clinical text (this feature *tightens* §3 O4);
      Grafana: no default credentials, no anonymous access, allow-list at the proxy; Docker socket read-only for Alloy.
- [x] **Multi-tenant (VIII)** — no table; logs are operator-only (no clinic sees any line); `organization_id` is a field, never
      a label; jobs keep iterating organisations explicitly (instrumentation reads, never changes, the context).
- [x] **Tests (IX)** — every FR mapped to tests (`tests/observability/*`, architecture, matrix); acceptance criteria SC-001…007 in the
      quickstart walk; no state machine added.
- [x] **New runtime dependencies justified** — none in npm; three infrastructure images (Complexity Tracking).
- [x] **1.2.0** — no migration; the drill is rate-limited; nothing sensitive logged (the purpose of the feature).
- [x] **1.3.0** — no clinic repository touched; drill route never reachable with a clinic token (realm test); no patient data on
      the platform answer; front-end only from `packages/ui`.
- [x] **1.4.0** — no clinic table; no new clinic resource (entitlements unchanged); support-session requests marked in logs;
      privileged sign-in unchanged.

**Post-design re-check (after Phase 1)**: still passing. *Analysis 2026-10-18*: the disabled GitHub CI conflicted with the merge-on-green rule — resolved by constitution 1.4.2 (local O10 checks recorded in quickstart.md while CI is off). The design adds no table, no clinic route, one platform route with
its matrix row, and only infrastructure images. One documentation drift to fix during implementation: the constitution's
1.3.0 text and the technology table name the public site "feature 029"; with observability taking 029 the public site becomes
**030** — a PATCH amendment (wording only) plus the numbering note in `specs/README.md`, `phases.md` and `docs/saas-docs`
cross-reference (task in Phase 8).

## Project Structure

### Documentation (this feature)

```text
specs/029-production-observability/
├── plan.md              # This file
├── research.md          # Gap audit (Part A) + decisions R1–R16 (Part B)
├── data-model.md        # Log line, event catalogue, masking list, alert rule, dashboards, settings
├── quickstart.md        # Validation and the 60-second acceptance test
├── contracts/
│   ├── log-line.md      # Line shape, rules, masking, proxy line
│   ├── events.md        # Event catalogue
│   ├── alerts.md        # Day-one alert rules
│   ├── endpoints.md     # /health version, platform log drill, reference header, console button
│   └── config.md        # Settings (App. B amendment)
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
server/
├── Dockerfile                                   # ARG/ENV APP_VERSION
├── src/
│   ├── config/
│   │   ├── env.ts                               # SERVICE_NAME, APP_VERSION, LOG_FORMAT, LOG_LEVEL validation/defaults
│   │   └── logger.ts                            # defaultMeta, context fields (operator_id, support_session), value masking, size cap
│   ├── shared/
│   │   ├── redact.ts                            # extended keys + value patterns
│   │   ├── request-context.ts                   # operatorId, origin reference, trusted incoming reference
│   │   ├── deployment.ts                        # console.* → logger
│   │   ├── mailer.ts                            # not-configured fallback without content; timedCall(smtp)
│   │   ├── storage.ts                           # timedCall(s3)
│   │   ├── error-tracking.ts                    # release = APP_VERSION
│   │   ├── channels/{post-json,smtp-email,log}.ts   # timedCall; log driver without recipient/text
│   │   └── log/
│   │       ├── events.ts                        # LOG_EVENTS catalogue + logEvent()
│   │       ├── error-fields.ts                  # errorFields() (no echoed data, stack frames only)
│   │       ├── outbound.ts                      # timedCall()
│   │       ├── jobs.ts                          # instrumentWorker(), withJobContext()
│   │       └── heartbeat.ts                     # app.heartbeat every 60 s
│   ├── middleware/
│   │   ├── request-context.middleware.ts        # trusted X-Request-Id
│   │   ├── access-log.middleware.ts             # event http.request, route pattern, ip, skip /health*
│   │   ├── error.middleware.ts                  # http.error, no body/query/headers, errorFields
│   │   ├── role.middleware.ts, entitlement/tenant-status/support/platform-role middleware   # access.denied
│   │   ├── rate-limit.middleware.ts             # rate_limit.hit
│   │   ├── platform-auth.middleware.ts          # operator_id binding
│   │   └── platform-audit.middleware.ts         # platform.action (writes)
│   ├── modules/
│   │   ├── auth/, mfa/, platform-auth/          # auth.* events
│   │   ├── role/, user/                         # role.changed
│   │   ├── support-access/, platform-support/   # support_session.started/ended
│   │   ├── message/message.queue.ts             # message.dispatch.failed; per-queue warn duplicates removed
│   │   ├── {audit,billing,campaign,communication,patient-import,trial,usage}/*.queue.ts   # instrumentWorker
│   │   ├── channel/channel.graph.ts             # timedCall(meta_graph)
│   │   ├── client-error/                        # client.error event
│   │   └── platform-health/                     # POST /health/log-drill (route, controller, service, validator)
│   ├── config/platform-permissions.ts           # health:drill (platform_owner)
│   ├── modules/platform-audit/                  # registry: health.log_drill
│   ├── app.ts                                   # /health version
│   ├── server.ts                                # process events, flush on crash, heartbeat start/stop
│   └── cli/log-drill.ts                         # drill + store query (scripts/log-drill.ts wrapper)
└── tests/
    ├── logging/                                 # schema, events, masking, patient-guard, error-fields, jobs, outbound, security-events, drill, request-reference
    ├── architecture/logging.test.ts             # no console.*, literal messages, no body/headers/patient args, catalogue usage
    └── platform/{routes.fixture,matrix,audit}   # drill row

admin/src/pages/Health.tsx (+ test, en/ar locale keys)   # Run logging drill (owner, step-up)

deploy/
├── compose.yaml                                 # x-logging json-file caps on every service; APP_VERSION build args
├── compose.observability.yaml                   # loki, alloy, grafana; mounts logs.caddy into web
├── Caddyfile                                    # log blocks + filters, strip client X-Request-Id, import conf.d/*.caddy
├── web.Dockerfile                               # caddy:2.10-alpine pin, APP_VERSION
├── env.production.example                       # new settings
├── scripts/deploy.sh                            # --build-arg APP_VERSION
└── observability/
    ├── loki.yaml                                # single binary, TSDB v13, retention ${LOG_RETENTION_DAYS}
    ├── alloy.alloy                              # docker discovery, json stage, labels, drops, write (retry forever)
    ├── logs.caddy                               # logs.<host> site, remote_ip allow-list → grafana:3000
    └── grafana/
        ├── provisioning/datasources/loki.yaml
        ├── provisioning/dashboards/dashboards.yaml
        ├── provisioning/alerting/{rules,contact-points,policies}.yaml
        └── dashboards/*.json                     # API overview, Request by reference, Errors last hour, By clinic, By user, Jobs & outbound, Security

docs/
├── operations/logging.md                        # runbook (schema, events table, settings, local run, masking, search, alerts, retention, access)
├── operations/{deployment,incident-response,go-live-checklist}.md   # links + observability steps
└── mvp-specification-v1.md                      # v1.24: §3, §17 rule 10, §22, App. B
.github/workflows/ci.yml                         # APP_VERSION build arg in publish (workflow stays disabled — owner to-do)
```

**Structure Decision**: extend the existing `server/` layers and `deploy/` topology; group the new logging helpers in
`server/src/shared/log/`; keep all observability infrastructure under `deploy/observability/` and one compose override file,
so the base stack is byte-for-byte unchanged in behaviour when the profile is off (apart from log rotation caps and the proxy
access log, which are wanted everywhere).

## Phases (for /speckit-tasks)

1. **Setup** — pin image tags; `shared/log/` skeleton; test folder; settings in `env.ts` + examples.
2. **Foundational** — logger `defaultMeta`, context fields, value masking, size cap, `logEvent` + catalogue, `errorFields`
   (blocks every story).
3. **US1** — gap audit document finalised (research Part A → `docs/operations/logging.md` appendix) — mostly done in research.
4. **US2** — reference trust, access line, error handler, process handlers, `/health` version, build args, Caddy log + strip.
5. **US4** — leak fixes (log driver, mailer), masking tests, patient guard, architecture scans (before US3 so new events are
   born safe).
6. **US3** — `instrumentWorker` on 8 queues, `timedCall` at 6 sites, security events at ~15 sites.
7. **US5** — compose override, Loki, Alloy, Grafana, Caddy site, json-file caps.
8. **US6** — alert rules, contact point, dashboards, heartbeat.
9. **US7** — drill route + console button + CLI; runbook; MVP spec v1.24; constitution PATCH numbering note; phases/status/README.
10. **Polish** — full verification, quickstart walk, D14 timing, commit/merge.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Three infrastructure images (Loki, Alloy, Grafana) in an optional compose override | The playbook's centralisation and alerting items cannot be met without a store, a collector and an alerting/search UI; owner chose self-hosted | A managed service (owner rejected third-party processing); app-side log shipping (couples the API to the store, FR-019); ELK/OpenSearch (too heavy for one pilot host) |
| English-only operator infrastructure text (alerts, dashboards, runbook) | Grafana provisioning has no i18n; the readers are the operator team | Duplicating every alert and dashboard in Arabic doubles maintenance for no user; the clinic app and console stay bilingual |
| Alloy reads the Docker socket (read-only) | Docker discovery labels each container's stream by service without per-service file paths, and works on Docker Desktop | Mounting `/var/lib/docker/containers` (Linux-only paths, breaks local Windows runs); app-side transports (rejected above) |
