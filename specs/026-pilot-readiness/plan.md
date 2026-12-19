# Implementation Plan: Pilot Readiness

**Branch**: `026-pilot-readiness` | **Date**: 2026-10-09 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/026-pilot-readiness/spec.md` (clarifications 2026-10-09: patient import in scope; rows without date
of birth or gender imported as *incomplete*; decisions D1–D23). MVP spec amended to **v1.21** (`653275a`) and the
constitution to **1.2.0** (`458e75a`) before this plan (constitution I).

## Summary

Make the finished MVP safe for one real clinic: the refresh token moves into an `HttpOnly` cookie with cross-site
protection, rotation grace, reuse detection and immediate revocation; sign-in gets per-address limits; production gets
no default credentials (a bootstrap command). The API answers only configured origins, sends security headers, knows
the real client address, limits bodies, tags every response with a reference, logs structured lines without personal
data and can forward errors to a tracker. Cache keys carry the organisation. Documents can live in a private
S3-compatible bucket (still streamed through the authorised endpoints). Encrypted hourly/daily backups the server
cannot read, with a restore that verifies itself. Container images, a single-server Compose topology behind Caddy with
a maintenance page, release/rollback by tag, a GitHub Actions pipeline with migration safety, dependency audit, bundle
budget, a backup round trip and the §22 journey in Playwright. Performance budgets on a generated pilot-plus dataset.
Clear connection states in the client. A spreadsheet import of the clinic's patients (preview, duplicates, apply in the
background, undo) with *incomplete* patients. A demo clinic, an in-app bilingual *Help* guide per role and the pilot
runbook. Decisions R1–R32 in [research.md](./research.md).

## Technical Context

- **Stack**: Express 5, Prisma 5, PostgreSQL 15, Redis 7 (`ioredis`, BullMQ), Winston; React 19, React Router 7,
  Vite 8, Tailwind 4 tokens; Node 24 (pinned by this feature).
- **New dependencies**: server runtime `helmet`, `@aws-sdk/client-s3`, `@sentry/node` (loaded only when
  `ERROR_TRACKING_DSN` is set); client runtime `read-excel-file` (lazy chunk); tooling `@playwright/test` (new `e2e/`
  package). Infrastructure images: `node:24-alpine`, `caddy:2-alpine`, `postgres:15-alpine` (+ `age`, `rclone`),
  `redis:7-alpine`, `minio/minio` (staging/E2E/CI only). Complexity Tracking below.
  > **Amendment, 19 December 2026 - PostgreSQL 16.** The pilot's infrastructure images are now `postgres:16-alpine`. The native Windows
  > installation ships PostgreSQL 16 from the EDB binaries (EDB's tested table lists 15 on Server 2016/2019 and 16 on 2019/2022), and a clinic on 16
  > while the harness and CI run 15 would be two databases, one of which nothing tests. The baseline text above stays as the record of what was
  > decided when; `deploy/compose.yaml`, `docker-compose.yml`, `deploy/compose.e2e.yaml` and the CI service containers carry the change.
- **Storage**: one migration `20261009120000_pilot_readiness` — enum `PatientImportStatus`, table `patient_imports`,
  `patients.previous_file_number` / `import_id`, four indexes, `patients:import` data step
  ([data-model.md](./data-model.md)). Redis key catalogue changes (hashed tokens, grace/used/revoked-before keys, rate
  limits, `org:`-prefixed cache keys).
- **Jobs**: BullMQ queue `patient-imports` (worker `patient-import:apply`, scheduler `patient-import:cleanup` hourly);
  backup job outside the API (cron in the `backup` container).
- **Seams** (verified, research header): `app.ts` middleware chain; `config/env.ts` helpers; `config/logger.ts`;
  `utils/response.ts` `errorResponse`; `middleware/error.middleware.ts` (413); `middleware/auth.middleware.ts`
  `authenticate`; `modules/auth/{auth.repository,auth.service,auth.controller,auth.validator,auth.constants}.ts`;
  `modules/user/user.service.ts` `updateUser` / `deleteUser`; `modules/dev/*` quick login; ~11 inline
  `x-forwarded-for` readers + `audit.middleware.ts` `clientIp`; `shared/rate-limit.ts` `hit`; `shared/cache.ts` +
  callers (appointment, holiday, working-hours, patient, invoice, invoice.credit, payment, insurer-payment, report,
  notification); `shared/storage.ts` (+ `images.ts`, `document.service.ts`); `server.ts` shutdown; patient
  `validator` / `service` / `repository` (`matchArms`, `findDuplicates`), `shared/sequence.ts` `nextSequenceTx`,
  `shared/csv.ts` `toCsv`; `report.repository.ts` `registrationRows` / `registrationsOn` / `seenRows`;
  `clinical-exchange` import pattern; `config/permissions.ts`; client `api/client.ts`, `context/AuthContext.tsx`,
  `preferences/store.ts`, `layout/{AppShell,TopHeader}.tsx`, `App.tsx` (lazy routes), `components/patients/*`,
  `pages/PatientsList.tsx`, `components/appointments/AppointmentDialog.tsx`, `components/ErrorBoundary.tsx`.
- **API surface** ([contracts/endpoints.md](./contracts/endpoints.md)): new `GET /health/ready`,
  `POST /auth/change-password`, `POST /client-errors`, seven `/patient-imports` routes; changed `login`, `refresh`,
  `logout`, `reset-password`, dev quick login (cookie), `PUT/DELETE /users/:id` (revocation), patient serialisation and
  search, `GET /reports/patients` and dashboard (imported patients); every error envelope gains `reference`.
- **Testing**: Jest + Supertest (`server/tests/{auth,security,observability,isolation,storage,patient-imports,
  migrations,architecture,cli}/`), MinIO-backed storage tests in CI (`S3_TEST_ENDPOINT`), Vitest + RTL
  (`client/src/test/...`), Playwright `e2e/` (critical path + Arabic), CI backup round trip, `perf-timing` on demand.
- **Targets**: SC-001…SC-013 of the spec; D14 budgets (500 ms p95 busiest reads, dashboard 1 s, first screen 3 s,
  initial JS ≤ 330 kB gzip).
- **Scale/Scope**: one organisation, one branch for the pilot; 20 000 patients / two years of activity as the
  performance reference; imports up to 10 000 rows.

## Constitution Check

*Pre-research and re-checked after Phase 1 design — passes with the justified items in Complexity Tracking.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; matches MVP | ✅ | MVP v1.21: §3 O1–O14, §6 rules 14–19 + endpoints, §7 rules 15–19 + `PatientImport` + endpoints, §15 notes, §16 rule 16, §17 rule 7, §19 indexes, §20 row + notes, §21 *Pilot Readiness*, §22 *Pilot Acceptance*, §24 note, App. B — amended before this plan. Endpoint paths match the amendment. |
| II | `phases.md` items | ✅ | Phase 6: End-to-end workflow testing, Performance optimization, Redis caching implementation, Security audit, Error handling & edge cases (rest), Data seeding for demo, User documentation / guide, Deployment configuration, preparation of Real clinic pilot test. Ticked at merge (see *Merge-time doc edits*); *Real clinic pilot test* stays open for the owner. |
| III | i18n | ✅ | Server keys `errors.{payload_too_large,too_many_attempts,cross_site_request,session_reused,session_revoked,service_unavailable,current_password_wrong}`, `patient_import.*` (reasons, statuses, columns' headings); client `auth.*`, `connection.*`, `help.*`, `patient_import.*`, `patients.incomplete*`, `support.*`, `reports.imported*`; the guide is the i18next namespace `help` (`public/locales/{en,ar}/help.json`, loaded on demand, rendered through `t()`, parity-tested like `translation.json` — R29); the proxy's maintenance page is static bilingual HTML outside React (Complexity Tracking). |
| IV | Kit only | ✅ | Pages use `components/ui` (`Modal`, `FormField`, `Input`, `Select`, `Checkbox`, `FilePicker`, `SegmentedControl`, `Table`, `Pagination`, `StatsGrid`, `Alert`, `Badge`, `Button`, `Card`, `PageHeader`, `Timeline`, `Popover`). One new primitive, `ProgressBar` (import progress), is added to `components/ui/` + `index.ts` + the gallery with its own test **before** the import page uses it (T057). The template download is two buttons (no menu primitive needed). |
| V | Envelope | ✅ | Every new response through `successResponse`/`createdResponse`/`errorResponse`/`fileResponse`; `errorResponse` gains `reference` (one place); 204 via `noContentResponse`. |
| VI | Layering, validators, migration, enums | ✅ | New module `patient-import` (routes, controller, service, repository, validator, constants + `patient-import.queue.ts`, `patient-import.rows.ts` pure checks); patient rules extracted to `modules/patient/patient.rules.ts` and reused; validators on every write (`change-password`, `client-errors`, imports); one migration (`prisma migrate dev`); new enum typed; `/health/ready` DB check lives in `config/db.ts` (config may use Prisma); CLIs in `src/cli/` call services, not Prisma. |
| VII | JWT, RBAC, audit, security | ✅ (justified items) | JWT on every new route except the amended public ones (`logout` cookie-auth, `health/ready`); `requirePermission('patients','import')`; §20 matrix replay + auth `CONTRACT` updated; audit: imports, undo deletions with snapshots, change-password, bootstrap (service-recorded, `selfAudited`); client errors not audited (Complexity Tracking); secrets only from env with production refusal; hashed cookie-only refresh tokens; rate limits on public routes; redaction. |
| VIII | UUIDs, timestamps, scoping, indexes | ✅ (one justified item) | `patient_imports` UUID PK, timestamps, `organization_id` + `branch_id`, §19 indexes in the same migration; every import query scoped by organisation; cache keys organisation-first. Undo hard-deletes untouched imported patients — Complexity Tracking. |
| IX | Tests | ✅ | `PatientImportStatus` state machine (every valid/invalid transition); §21 *Pilot Readiness* #1–#20 each tested; spec acceptance scenarios per story; E2E §22 journey; isolation (cache), redaction, revocation, rate limits, CSP, migration grants replay; fixture-free (no client/server rule mirror added). |
| — | Dependencies | ✅ justified | See Complexity Tracking. |
| — | Rollback-safe migrations, rate limits, logging (1.2.0) | ✅ | The migration is additive only; new public/expensive routes rate-limited (auth buckets, `client-errors`, general ceiling); nothing sensitive logged (redaction test). |
| — | Minimize steps (`docs/rules.md` §6a) | ✅ | [contracts/ui.md](./contracts/ui.md): Help 1 click, screen topic 2; import 3 clicks + file; complete details 1; change password 2 + save; undo 2. Every new component mounted (banner in `AppShell`, Help button in `TopHeader`, Import button in `PatientsList`, *Incomplete* badge in hub/list/picker/dialogs). |

## Project Structure

### Documentation (this feature)

```text
specs/026-pilot-readiness/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md, tasks.md
├── contracts/{endpoints,ui,operations}.md
└── checklists/requirements.md
```

### Source Code (repository root)

```text
.nvmrc                                                      # NEW 24
.github/workflows/ci.yml                                    # NEW (R23)
deploy/                                                     # NEW (R20–R21): Caddyfile, compose.yaml, compose.e2e.yaml,
  env.production.example, maintenance/index.html, backup/{Dockerfile,backup.sh,restore.sh,crontab},
  scripts/{deploy.sh,rollback.sh}
e2e/                                                        # NEW (R24): package.json, playwright.config.ts, global-setup.ts,
  critical-path.spec.ts, arabic.spec.ts, fixtures/{xray.png,patients-1000.xlsx,patients-1256.csv}
docs/operations/*.md                                        # NEW (contracts/operations.md)
docs/audits/2026-10-security-review.md                      # NEW (D20)
server/
  Dockerfile, .dockerignore                                 # NEW
  package.json                                              # engines, helmet, @aws-sdk/client-s3, @sentry/node
  prisma/schema.prisma; prisma/migrations/20261009120000_pilot_readiness/migration.sql
  src/app.ts                                                # requestContext → helmet → cors allowlist → i18n → webhooks →
                                                            #   rate limits → body parsers (import 8 MB first) → access log →
                                                            #   audit → health/ready → routes (+ patient-imports, client-errors)
  src/server.ts                                             # trust proxy, error tracking init, server.close() on shutdown,
                                                            #   patient-import worker/scheduler
  src/config/env.ts                                         # App. B v1.21 vars, APP_ENV, production refusals
  src/config/logger.ts                                      # context + redaction formats
  src/config/db.ts                                          # pingDatabase()
  src/middleware/{request-context,security,rate-limit,access-log}.middleware.ts   # NEW
  src/middleware/{auth,error}.middleware.ts                 # revoked-before check, iat_ms; 413 key, reference
  src/utils/response.ts                                     # errorResponse + reference
  src/shared/{request-context,request-meta,cookies,deployment,weak-passwords,error-tracking}.ts   # NEW
  src/shared/{rate-limit,cache,storage}.ts                  # hitWindow; org-first keys + CACHE_BYPASS; S3FileStorage + ready()
  src/modules/auth/*                                        # cookie transport, hashing, grace/reuse, revokeUser, change-password
  src/modules/user/user.service.ts                          # revocation calls
  src/modules/dev/*                                         # cookie
  src/modules/client-error/*                                # NEW (routes, controller, service, validator) — no repository (no data)
  src/modules/patient/{patient.rules.ts NEW, validator, service, repository, constants}   # previous_file_number, incomplete, search
  src/modules/patient-import/*                              # NEW module + queue + rows
  src/modules/report/{report.repository,report.patients,report.dashboard,report.csv}.ts   # imported patients
  src/modules/{appointment,holiday,working-hours,invoice,payment,insurer-payment,notification}/…   # cache key builders
  src/modules/{audit,appointment,auth,billing-settings,campaign,communication,consent,dental,dev,encounter,holiday}/*controller.ts  # clientIp helper
  src/config/permissions.ts; src/modules/audit/audit.registry.ts   # patients:import; selfAudited
  src/cli/{bootstrap,demo-clinic,storage-copy,verify-restore,communication-tick,campaign-tick}.ts   # NEW / moved
  src/config/locales/{en,ar}/translation.json
  scripts/{seed.ts,seed-report-demo.ts}                     # assertNotProduction
  scripts/{perf-data.ts,perf-timing.ts,check-migration-safety.mjs}   # NEW
  scripts/{communication-tick.ts,campaign-tick.ts}          # thin wrappers over src/cli
  tests/{auth,security,observability,isolation,storage,patient-imports,cli}/*.test.ts   # NEW folders
  tests/architecture/{security.test.ts NEW, auth-matrix.test.ts}; tests/rbac/matrix.test.ts;
  tests/migrations/patient-import-grants.test.ts; tests/setup/{env.ts,global-setup.ts}   # DATABASE_URL/REDIS_DB from env (CI shards)
client/
  Dockerfile, .dockerignore                                 # NEW
  package.json                                              # engines, read-excel-file
  vite.config.ts                                            # dev proxy /api → :5000, build.manifest, modulePreload.polyfill false
  scripts/check-bundle-size.mjs                             # NEW
  public/locales/{en,ar}/help.json                          # NEW i18next namespace `help` (R29)
  src/api/client.ts                                         # memory token, cookie refresh, Web Locks + BroadcastChannel,
                                                            #   connection store hooks, 429/503/reference handling
  src/api/{connection.ts NEW, auth.ts, patient-imports.ts NEW, client-errors.ts NEW, patients.ts}
  src/context/AuthContext.tsx; src/preferences/store.ts     # restoring state, no token/user in storage
  src/layout/{AppShell,TopHeader,UserMenu}.tsx; src/layout/ConnectionBanner.tsx NEW
  src/components/auth/{ChangePasswordDialog.tsx NEW, CookieNotice.tsx NEW}
  src/components/ErrorBoundary.tsx                          # reference + report
  src/pages/{Help.tsx NEW, PatientImport.tsx NEW, PatientsList.tsx, EditPatient.tsx}
  src/components/help/{helpTopics.ts,HelpTopic.tsx,HelpButton.tsx}    # NEW (topic metadata: roles, screens)
  src/components/ui/ProgressBar.tsx (+ index.ts, pages/dev/Gallery.tsx)   # NEW kit primitive (import progress)
  src/components/patient-import/{readFile.ts,template.ts,PreviewTable.tsx,ImportHistory.tsx,UndoDialog.tsx}   # NEW
  src/utils/csv-parse.ts                                    # NEW
  src/components/patients/{PatientForm.tsx, form-values.ts, IncompleteBadge.tsx NEW, PatientPicker.tsx, PatientStrip.tsx,
    PatientCard.tsx}, src/components/patients/hub/PatientHubHeader.tsx; src/components/appointments/AppointmentDialog.tsx
  src/components/reports/PatientsTab.tsx                    # imported
  src/App.tsx                                               # lazy heavy pages, /help, /patients/import
  public/locales/{en,ar}/translation.json
  src/test/{api,context,layout,components,pages,help}/…     # NEW/updated tests
```

**Structure Decision**: the existing web-application layout (`server/` + `client/`) plus three top-level folders that
are not application code: `deploy/` (runtime topology), `e2e/` (browser journey, its own `package.json`), `.github/`
(pipeline). One new server module `patient-import`, one tiny `client-error` module, production commands under
`server/src/cli/`.

## Implementation order

1. **Setup**: `.nvmrc` + `engines`; dependencies; env variables (`APP_ENV`, `CORS_ORIGINS`, `TRUST_PROXY`,
   `COOKIE_SECURE`, `MAX_JSON_BODY`, `RATE_LIMIT_*`, `ERROR_TRACKING_DSN`, `SUPPORT_*`, `S3_*`, `CACHE_BYPASS`) with
   production refusals; test setup accepts `DATABASE_URL`/`REDIS_DB` from the environment; CI skeleton
   (`lint-types`, `server-test`, `client-test`, `migrations`, `audit`) so every later story runs in CI.
2. **Foundational**: request context + reference in `errorResponse` + access log + redaction; `clientIp` helper +
   `trust proxy`; organisation-first cache keys (all callers) + cache isolation test; `assertNotProduction`; the
   migration (enum, table, columns, indexes, grants) + `patients:import` in the catalogue; `patient.rules.ts`
   extraction (no behaviour change).
3. **US1 Sessions** (P1): hashing, cookie transport, cross-site check, grace/reuse, `revokeUser` + `iat_ms` +
   `authenticate`, user-service revocation, change-password, rate-limit middleware + buckets, bootstrap CLI, seed
   guards; client memory token, restore on load, cross-tab lock, legacy key erase, change-password dialog, cookie notice.
4. **US2 Front door** (P1): helmet + CORS allowlist + body limits + 413; architecture tests (unsafe SQL, unsafe HTML,
   open CORS, `x-forwarded-for`, cache-key builders, seed guards); security review document and its fixes.
5. **US3 Deploy & observe** (P1): `/health/ready` + storage `ready()`; graceful shutdown; error tracking + client
   errors; Dockerfiles, Caddyfile, maintenance page, compose files, env example, deploy/rollback scripts; tick CLIs moved.
6. **US4 Data safety** (P1): S3 driver + MinIO tests; `storage-copy`; backup image and scripts; `verify-restore`.
7. **US5 Patient import** (P1): server module (preview, rows, apply job, discard, cleanup, undo), incomplete
   serialisation, previous file number + search, report changes; client import page, template, reading, preview,
   progress, history, undo; incomplete badge + complete details + form rule.
8. **US6 CI & E2E** (P1): complete `ci.yml` (`build`, `e2e`, `backup-restore`, `publish`), migration-safety and
   bundle-size scripts, `e2e/` journey + Arabic pass.
9. **US7 Performance** (P2): lazy pages + bundle budget; `perf-data`, `perf-timing`, `CACHE_BYPASS`; measure; fix
   every read over budget.
10. **US8 Connection states** (P2): connection store, interceptor retries, banner, 429/503/reference messages.
11. **US9 Help & demo** (P2): `help` namespace content + topic metadata + page + button + coverage tests; `demo-clinic` CLI.
12. **US10 Runbook** (P3): `docs/operations/*`.
13. **Polish**: full suites, lint, builds, E2E green in CI, quickstart walk (EN/AR), docs, merge `--no-ff`, push.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Runtime dependency `helmet` | Complete, maintained security-header set (CSP, HSTS, CORP, nosniff, referrer) | Hand-written headers drift as browsers change; helmet has no transitive dependencies |
| Runtime dependency `@aws-sdk/client-s3` | S3-compatible storage for any provider (FR-021) | Provider SDKs lock the choice D3 leaves open; a hand-written SigV4 client is security-sensitive code to own |
| Runtime dependency `@sentry/node` (optional load) | FR-020 forwarding to Sentry-compatible trackers incl. self-hosted (D7) | A hand-rolled envelope protocol is fragile; loaded only when configured, so no cost otherwise |
| Client dependency `read-excel-file` (lazy chunk) | Read `.xlsx` in the browser so the server never parses binary files (R31) | Server-side `xlsx`/`exceljs` adds parser attack surface (SheetJS npm build carries advisories); asking clinics for CSV only loses the Excel users the owner expects |
| Tooling package `e2e/` with `@playwright/test` | §22 journey in a real browser in CI (FR-036) | API-only journey does not test the screens; adding Playwright to `client/` mixes jsdom and browser runners and slows client installs |
| Undo hard-deletes untouched imported patients (constitution VIII "never hard-deleted", MVP §7 rule 4) | A mistaken import must be reversible without leaving thousands of inactive rows that match every re-import as duplicates and clutter searches (§7 rule 18) | Soft delete keeps the mess; only patients with no clinical, financial, scheduling or messaging row and no edit are removed, inside 30 days, each with its full before-snapshot in the immutable audit log; amended in MVP §7 rule 4 |
| Personal data held as JSON on `patient_imports.rows` for up to 24 h | Preview, row paging, refused-rows download and apply need the checked rows (FR-046–FR-047) | Re-uploading the file for apply doubles the work and the risk; storing the file (D21 forbids keeping it); rows are cleared on apply/discard/expiry and never logged |
| `POST /client-errors` writes no audit entry (constitution VII "every write") | It changes no data; it only writes a log line (MVP §17 rule 7) | Auditing crash reports would flood the audit log with non-actions |
| Public routes widened (`logout` by cookie, `health/ready`) | Logout must work with an expired access token; the hosting monitor polls readiness unauthenticated | Amended in constitution 1.2.0 VII; both protected (cross-site check / reveals only dependency names) |
| General per-address limit fails open when Redis is down | Redis outage already blocks sessions; failing closed on every read would turn a cache outage into a total outage for signed-in users | Auth buckets fail closed (they guard credentials) |
| `perf-data.ts` writes `audit_logs` and other tables with `createMany` directly | 1 000 000 audit rows through services would take hours; scripts are outside the layering rule (dev-only, refused in production) | Services for the demo clinic (R30) where realism matters |
| Maintenance page text is static bilingual HTML, not `t()` (constitution III) | The proxy serves it exactly when the API — and often the web application — cannot run; it must not depend on JavaScript or the locale loader | A React page cannot render while the bundle or the API is down; both languages are shown side by side so no language switch is needed; reviewed with the Arabic copy in T080 |
| Branch protection on `master` is an owner setting | GitHub settings are outside the repository | Documented in `docs/operations/release-rollback.md` and the go-live checklist (amended 2026-11-06, DOC-02: hosted GitHub CI is disabled by the owner and no hosted run gates `master`; the gate is the recorded local checks, `.specify/memory/constitution.md` 1.4.2) |

## Merge-time doc edits (applied in the final docs commit just before the merge)

- `phases.md` Phase 6: tick *End-to-end workflow testing*, *Performance optimization*, *Redis caching implementation*,
  *Security audit*, *Error handling & edge cases*, *Data seeding for demo*, *User documentation / guide*,
  *Deployment configuration* with a short 026 note each; *Real clinic pilot test* stays open with "prepared by 026 —
  the owner's pilot week"; banner line for 026.
- `specs/README.md`: row 026 → ✅ implemented (date, branch, MVP v1.21).
- `CLAUDE.md`: commands (deploy, bootstrap, demo, storage-copy, backup/restore, perf, e2e, CI), project structure
  (`deploy/`, `e2e/`, `.github/`, `server/src/cli/`, new middleware and shared files, `patient-import`, `client-error`,
  help, connection banner, import page), session model note (cookie, memory token).
- `docs/rules.md`: error envelope `reference`; logging and redaction rules; cookie session and `X-Requested-With`;
  cache-key builders; client IP helper; rollback-safe migrations; rate limits for new public routes.
- `docs/status-report.md`: the 026 hand-off (built, verified, owner steps 13–16 of the quickstart).
- `docs/saas-docs/CURRENT_STATE.md` / `SECURITY_AND_COMPLIANCE.md`: F9, F10, F13 fixed; shipped controls updated (R6,
  R8, R12, R16 as streamed downloads, D25, T15, T16).
- Memory/handoff: next is the owner's pilot (D3 decision, walks, pilot week), then 027.
