# Clinic Management System — Agent Context

Bilingual (Arabic/English) clinic management platform: single-branch dental clinic first, architected
to scale to multi-specialty clinics and hospitals. TypeScript monorepo — `server/` (Express + Prisma), `client/` (React + Vite clinic app), `admin/` (operator console),
`landing/` (Astro public site) and `packages/ui` (shared kit). Development is guided by the product spec and project rules. The owner has directed that implementation proceed directly without Spec Kit.
Owner instructions in chat authorize requested work. Do not require separate Lane 3 approval. Preserve existing security, data, and quality standards.
The repository also contains an existing Spec Kit installation, which is not used for implementation.
(`uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.0.8`). Features 001–064 are built and merged, except 062 (export quality, in progress); 042 was the
`uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.0.8`). Features 001–064 are built and merged, except 062 (export quality, in progress); 042 was the
production readiness audit (no build) and prescriptions phase 2 is on hold (MVP v1.63.17, 2026-11-06); `AGENTS.md` holds the rules for Codex, which maintains the project from here on.

> **Mandatory owner engineering policy (2026-12-15):** Read [docs/engineering-rules.md](docs/engineering-rules.md) before all work. All 28 rules apply. The PR and exact-SHA approval workflow supersedes historical automatic-merge/no-PR instructions. Feature 079 follows its separately approved planning and execution gates.

> **Feature 079 · continuing the work (2026-12-17):** read [docs/agents/079-continuation.md](docs/agents/079-continuation.md) **first**. It carries the current state (master sha, what is merged, what is open), the 27-day prototype order, the 33 deferrals with their issue numbers, the decisions that must not be reopened, the merge and verification rules this feature is held to, and the one open gate. Where it conflicts with older workflow notes in this file, it wins for 079 work.

> **Feature 079 · WP-01 execution (2026-12-16):** the session that executes WP-01 reads [docs/agents/wp-01-execution-lead.md](docs/agents/wp-01-execution-lead.md) before any WP-01 work: the sequential chain and its ISO preflight gate, the work that moves alongside it, the stop conditions, what it reports and what it never does.

## Read first, in this order

- **`docs/engineering-rules.md`** — authoritative engineering workflow and approval rules.
00. **`docs/agents/current-plan.md`** — THE plan to continue from (owner 2026-11-09): one working copy, the main
   project folder, no new worktrees; the next steps in order, who does each, and what waits on the owner.
0. **`docs/agents/claude-queue.md`** — tasks Codex (or another agent) was blocked on and handed over (AGENTS.md §0a).
   It is the owner's review gate (2026-11-09): keep its status table current; take the open tasks in order; when one is
   finished, move its entry with the commit to `docs/agents/claude-queue-done.md` and remove it from the queue.
1. `docs/mvp-specification-v1.md` — **the authoritative product spec.** Everything you build must
   match it (entities, endpoints, state machines, business rules, permissions). Use the index below.
2. `.specify/memory/constitution.md` — the nine non-negotiable principles + the Constitution Check
   gates every plan must pass.
3. `docs/rules.md` — detailed coding standards (i18n, design system, API envelope, layering, git).
4. `phases.md` — what is done / what is next. Update it before and after every feature.
5. `docs/agents/claude-queue-done.md` — finished tasks with their commits (the old `docs/status-report.md` was archived to
   `docs/archive/status-report-2026-11.md` on 2026-11-10; it is history, not maintained). Before 2026-11-10 it held: what is built, what the agent verified, what the owner
   must test manually. Update it at the end of every feature.
6. `specs/README.md` — the feature backlog mapping remaining work to `/speckit-specify` prompts.
7. `docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md` and `16-status-2026-10-31.md` — the current
   finish plan and what has been merged under it.

### MVP spec index (`docs/mvp-specification-v1.md`)

| § | Topic | § | Topic |
|---|---|---|---|
| 1 | Vision & MVP definition | 13 | Module 9 — Communication Center |
| 2 | Tech stack & architecture decisions | 14 | Module 10 — Segmentation & Marketing Consent |
| 3 | High-level architecture, module layout | 15 | Module 11 — Reporting Dashboard |
| 4 | Domain model & ERD | 16 | Module 12 — Documents |
| 5 | Module 1 — Organization & Branch | 17 | Module 13 — Audit Log |
| 6 | Module 2 — Users, Roles, Permissions, Auth | 18 | Core workflows & state machines |
| 7 | Module 3 — Patient Management | 19 | Database design, indexes, migrations |
| 8 | Module 4 — Appointments & Waitlist | 20 | Permission matrix (role × resource × action) |
| 9 | Module 5 — Visit / Encounter | 21 | Edge cases & business rules |
| 10 | Module 6 — Dental (odontogram) | 22 | Acceptance criteria |
| 11 | Module 7 — Treatment Plans | 23 | Out of scope (post-MVP) |
| 12 | Module 8 — Billing & Payments | 24 | Phased execution plan |
| 25 | Platform (SaaS) Administration (v1.22, 027; v1.23, 028) | 26 | Public site, specialty registry & growth (part 1 built in 028, part 2 in 031, 033, 036) |
| 27 | Specialty modules — Dermatology (v1.34, 038, beta) | 28 | Prescriptions (v1.51, 053; phase 2 on hold) |
| 29 | Visit Documents (v1.63.14) | App. A | Naming conventions |
| App. B | Environment variables | | |

**SaaS track (Phases 7–11, features 027–038, all merged)**: `docs/saas-docs/` holds the roadmap, architecture and decision
register (below the MVP spec — it authorises nothing until the spec is amended). Owner decisions 2026-10-12: the
operator console is a separate app `admin/` (Vite + React, `admin.<domain>`), the public site is `landing/` (Astro +
React islands, 031), both on a shared `packages/ui` under root npm workspaces (`server/` and `e2e/` stay standalone);
constitution 1.3.0 adds the platform realm and isolation-by-construction rules. `docs/saas-docs` use older feature
numbers (see the 2026-10-12 note in `specs/README.md` and `docs/saas-docs/README.md`).

## Task workflow

Owner instructions in chat authorize the requested work. Do not require separate Lane 3 approval. Implement directly without Spec Kit. Preserve the existing product specification and security, data, testing, and coding standards.

## Spec Kit workflow (historical reference, do not use for implementation)

```
/speckit-specify <what> — implements Spec §N (Module M); covers phases.md: <items>
/speckit-clarify        (optional — recommended for clinical modules)
/speckit-plan           → plan.md, research.md, data-model.md, contracts/, quickstart.md
/speckit-tasks          → tasks.md
/speckit-analyze        (must pass before implementing)
/speckit-implement
```

- Use the approved feature branch from updated master; Spec Kit artifact paths remain `specs/NNN-short-name/`.
- **When implementation finishes:** record verification and prepare a PR under `docs/engineering-rules.md` rules 1–13. Required CI, independent review and exact head-SHA owner approval precede merging. No automatic merge, direct master push or deployment.
- Every `/speckit-specify` prompt **must cite the spec section(s)** and the `phases.md` items.
- `/speckit-constitution` amends `.specify/memory/constitution.md` (semantic versioning).
- Helper scripts are PowerShell: `.specify/scripts/powershell/*.ps1`.

## Commands

```powershell
docker compose up -d                 # postgres:16 (host port 5433) + redis:7 (6379) - Redis is required for the hosted profile

cd server
npm run dev                          # nodemon src/server.ts → http://localhost:5000
npm run build && npm start           # tsc → dist/server.js
npm test                             # Jest + Supertest against clinic_system_test (auto-created/migrated)
npm run lint                         # oxlint
npm run prisma:migrate -- --name <slug>   # schema change (never `db push` — constitution VI)
npm run prisma:deploy                # apply recorded migrations (fresh env / CI / production)
npm run prisma:baseline              # adopt a pre-existing db-push database (marks 0_init applied)
npm run seed                         # idempotent: org/branch/permissions/system roles/owner (admin@clinic.com)
# DEV_QUICK_LOGIN=true (server/.env)  → one-click per-user sign-in on the login page; server mounts it only with NODE_ENV=development, client only in Vite dev builds
                                      #   027: the same flag also gives the operator console (admin/, port 5174) a *Dev sign-in* button for the oldest active platform owner
                                      #   (`POST /api/v1/dev/platform-quick-login`; create that owner first with `node dist/cli/platform-bootstrap.js` / `npx tsx src/cli/platform-bootstrap.ts`)
# DEV_TIME_TRAVEL=true (server/.env, with NODE_ENV=development)  → 055: a *Dev clock* control in the clinic header moves the API and the browser
                                      #   clock together (`GET/PUT/DELETE /api/v1/dev/clock`, Redis `dev:clock:offset_ms`; DB defaults stay real; no control in admin/)
npm run typecheck                    # tsc --noEmit (src + tests)
node dist/cli/bootstrap.js --org-name <name> --country <ISO-2> --owner-email <email> [--branch-name <name>] [OWNER_PASSWORD_FILE=<path>]
                                      # production org + branch + Owner, refuses a weak/well-known password and a second run (026)
node dist/cli/demo-clinic.js [--size small|full] [--reset] [--showcase] [--json]   # fictional bilingual demo clinic, refused in production (026; 033 showcase story + ids for the tour capture)
node dist/cli/storage-copy.js [--dry-run]                    # local → S3 upload copy + verification (026)
node dist/cli/verify-restore.js <manifest.json>              # row/migration/storage-key parity check after a restore (026)
npm run db:roles                                              # 028: create/refresh the clinic_app and clinic_bypass roles (DB_APP_PASSWORD / DB_BYPASS_PASSWORD); the deploy migrate job runs it
                                                              #   expands the ${...} references of DATABASE_MIGRATION_URL (or --url) before connecting, like the server does for its own URLs
node dist/cli/rls-check.js                                    # 028: every clinic table has forced row-level security
node dist/cli/trials-tick.js [--at <ISO>]                     # 028: the daily trial / support-session / lead-retention job, once (031: + expired sign-ups, old site events)
node dist/cli/billing-tick.js [--at <ISO>]                    # 032: the hourly subscription billing run, once (renewals, retries, grace, bank transfer, reminders, e-invoice retries)
node dist/cli/lifecycle-tick.js [--at <ISO>]                  # 034: the daily tenant-lifecycle run, once (export expiry, deletion reminders + due deletions, data-request reminders, domain re-checks)
node dist/cli/identity-check.js [--json]                      # 035: before/after the identity migration — case clashes, one person per staff row, no orphan or e-mail drift
npx tsx scripts/perf-data.ts [--volume <preset>]             # pilot-plus dataset for budget timing, development only (026)
npx tsx scripts/perf-timing.ts --base-url <url>              # p50/p95 per endpoint against the D14 budgets (026)

cd client
npm run dev                          # Vite dev server (dev proxy /api → http://localhost:5000)
npm run build                        # tsc -b && vite build
npm run build:check                  # build + check-bundle-size.mjs against the client bundle budget (026)
npm test                             # Vitest + RTL (jsdom)
npm run lint                         # oxlint
npm run typecheck                    # tsc -b

cd ../landing                        # 031: the public site (Astro static, http://localhost:4321; Arabic at /, English at /en/)
npm run dev                          # PUBLIC_API_URL (default http://localhost:5000) / PUBLIC_APP_URL (default http://localhost:5173)
npm run build                        # snapshot.mjs (registry + plans from the API, fallback JSON otherwise) → astro build → check-claims
npm test ; npm run lint ; npm run typecheck

cd ../e2e                            # 026: Playwright against the real built images (needs docker compose — see global-setup.ts)
npx playwright test                  # critical-path.spec.ts (MVP §22, 23 steps) + arabic.spec.ts + console / support-session / entitlements (027-028)

docker compose -f deploy/compose.yaml --profile local-services --profile local-s3 --env-file deploy/.env.staging up -d
                                      # 026: the production-like stack (Caddy + TLS, Postgres, Redis, MinIO, backup job)
deploy/scripts/deploy.sh <tag>       # migrate first, then the new image; deploy/scripts/rollback.sh reverts (026)
```

Health check: `GET http://localhost:5000/health` (liveness) and `GET http://localhost:5000/health/ready` (database +
Redis + storage, 503 `{status:'not_ready', failing:[...]}` when one is down — 026). API base: `http://localhost:5000/api/v1`.

**Session model (026)**: the refresh token travels only in an `HttpOnly`/`Secure`/`SameSite=Strict` cookie scoped to
`/api/v1/auth` (never a response body, never browser storage); the access token lives in a client memory variable
only and is restored on load by one silent `POST /auth/refresh` (Web Locks + a `BroadcastChannel` so concurrent tabs
share one refresh). `POST /auth/refresh` and `POST /auth/logout` additionally require an allowed `Origin`/`Referer`
**and** `X-Requested-With: clinic-web` — a cross-site form post or a bare `curl` cannot drive either route even with
a stolen cookie. In development the Vite dev-server proxy makes the client and API same-origin so the cookie works
over plain HTTP; in production both sit behind the same reverse proxy (`deploy/Caddyfile`).

## Project structure (actual — the spec's `.js` names are realised as `.ts`)

```
server/src/
  app.ts, server.ts                  # Express app / entry (Prisma connect, Redis ping)
  config/{db,redis,i18n,env,logger}.ts   # Prisma client, ioredis, i18next (sync-loaded locales), validated env (+ UPLOAD_DIR/MAX_FILE_SIZE/
                                     #   STORAGE_DRIVER since 012 — 'local' or, since 026, 's3'), winston
  config/permissions.ts              # SPEC §20 IN CODE: catalogue + default grants per system role (synced to DB at boot)
  middleware/{auth,role,audit,error,validate}.middleware.ts   # role: requirePermission(resource, action) DB-resolved per request, requirePermissions(...pairs)
                                     #   for routes needing several grants at once (012, one effectivePermissions lookup); requireAnyPermission(...pairs)
                                     #   passes on any one grant and sets req.permissions (017: finding writes = encounters:update | record_findings);
                                     # audit: spec §17 capture (snapshot → response → diff → queue) driven by modules/audit/audit.registry.ts
                                     #   (readSubs: sub-paths that count as a sensitive read e.g. /download; softDelete: DELETE takes a before-snapshot, 012;
                                     #   selfAudited: sub-paths whose writes are recorded by their own service, e.g. PUT /appointments/:id/intake — 020)
  modules/<m>/<m>.{routes,controller,service,repository,validator,constants}.ts
                                     # existing: auth (Redis refresh tokens, lockout, reset), organization, branch, room, working-hours, holiday,
                                     # appointment (+ appointment.availability.ts: slots/refusals), waitlist, provider (schedules),
                                     # role, user (+ GET/PATCH /users/me/preferences: self-service, validated keys, service-recorded audit — 014),
                                     # patient, permission, audit (+ audit.queue.ts, audit.registry.ts),
                                     # encounter (+ encounter.timeline.ts: patient-timeline source; 017: findings — a diagnosis row has a kind (diagnosis/symptom/sign/
                                     #   chronic_condition), certainty, catalogue snapshot, teeth; chronic findings append to the patient in one transaction; assistants see
                                     #   the branch's in-progress visits — FindingAccess), service (read-only catalogue for procedures),
                                     # clinical-catalog (017: per-organisation bilingual catalogue — search / most used / admin list / create / update / (de)activate,
                                     #   clinical-catalog.seed.ts = 202 ICD-10-CM K00–K14 codes + symptoms, signs, chronic conditions; seedOrganization is insert-only),
                                     # dental (+ dental.hooks.ts: registers onEncounterOpened/beforeProcedureSave/onProcedureSaved),
                                     # treatment-plan (+ treatment-plan.hooks.ts: registers the clinical-hooks v2 link/complete/revert handlers,
                                     #   treatment-plan.timeline.ts: patient-timeline source) — plans, phases, planned procedures, amend, bulk tooth planning
                                     # document (+ document.timeline.ts: patient-timeline source, document.upload.ts: multer middleware) — upload,
                                     #   list/detail/download, update, archive/restore (012); two routers: documentRoutes, patientDocumentRoutes
                                     # perio (019: periodontal charting — patientPerioRoutes /patients/:id/perio-exams + perioRoutes /perio-exams; exam draft -> completed -> draft,
                                     #   reopen = perio_chart:reopen (Owner/Admin); 32 tooth readings are created with the exam (missing teeth skipped, implants flagged via
                                     #   dental.service.toothStatusesByNumber); PUT /perio-exams/:id/teeth/:n saves one tooth with its sites (last write wins, "overwritten" flag);
                                     #   completion fixes the summary; perio.timeline.ts = patient-timeline source)
                                     # intake (020, MVP v1.15: visit intake — appointmentIntakeRoutes /appointments/:appointmentId/intake + encounterIntakeRoutes
                                     #   /encounters/:encounterId/intake, both mounted before their parent; GET/PUT, one visit_intakes row per appointment and per visit,
                                     #   resolved at read time (a visit with an appointment reads the appointment's row; a save from the visit stamps encounter_id);
                                     #   imports the appointment and encounter services, never the reverse; records its own audit entries (create / per-field update /
                                     #   appointment-side read of `visit_intake`); intakeService.forAppointment / forEncounter / latestForPatient = no-access-check lookups for 021),
                                     # follow-up (020: GET /follow-ups behind follow_ups:read — rows built in memory from registered sources; follow-up.sources.ts =
                                     #   registerFollowUpSource / FollowUpRow / FollowUpSource + the built-in `follow_up` source (completed visits with follow_up_needed,
                                     #   minus later completed visits of the pair and rows over 12 months old unless older=true; booking = earliest scheduled/confirmed appointment),
                                     # 021 US1-US13 (clinical depth and patient hub, MVP v1.16 — see specs/021-clinical-depth-patient-hub/tasks.md for full
                                     #   detail): hub, cycle, chart-depth, dental-depth and perio-depth modules extend the patient profile, appointment/visit
                                     #   cycle and dental/perio charts; a report-events module backs print/PDF/image export,
                                     # clinical-exchange (021 US14: anonymise.ts/fhir.ts/csv.ts — FHIR R4 Bundle with ADA Universal + ISO 3950 tooth coding,
                                     #   LOINC-coded perio Observations under panel 86603-8; GET /patients/:id/clinical-export, /perio-exams/:id/export,
                                     #   POST /clinical-exports/cohort; import preview/apply/discard through the dental repository, clinical_import_id-stamped,
                                     #   clinical_data:export/export_anonymised/export_cohort/import — doctor's export_anonymised is scope "own"),
                                     # microbiology (021 US15: CRUD on the existing microbiology_samples table, 12-code panel, soft delete) + research
                                     #   (021 US15: GET /perio-exams/:id/surface-areas, /perio-analytics/calibration (flags same-examiner, warns >7 days
                                     #   apart), /perio-analytics/change — behind perio_chart:analyze; both modules have no direct Prisma access themselves)
  # 022 (billing, MVP v1.17 — see specs/022-services-billing-payments/tasks.md): server modules service + service-category (catalogue, ServiceStatus enum,
                                     #   default_price + provider fees), billing-settings (VAT, citizen exemption, default fees, terms), insurance-company, invoice (draft from a visit
                                     #   or plan, lines, issue / cancel / credit note, yearly INV-YYYY-NNNNN numbering), payment (+ refund), insurer-payment (allocations), billing
                                     #   (balance, receivables, cash summary, provider income); shared/billing-math.ts + coverage.ts + visit-category.ts + money.ts = pure rules
                                     #   (parity-tested against tests/fixtures/billing-reference.json, mirrored on the client);
                                     #   client: pages Invoices / Invoice / Payments / InsurerReceivables / CashSummary / MyIncome / AdminServices / AdminBillingSettings
                                     #   (nav.billing section), components/billing/ (BalanceChip, BillingTab = hub tab, Payment / Refund / CreditNote / InsurerPayment / PlanInvoice /
                                     #   InvoiceLine dialogs), reports/{Invoice,Receipt,CreditNote,Statement,CashSummary}Report on ReportDocument, utils/money.ts formatMoney
                                     #   2026-10-08 (bugfix/no-charge-visits, MVP §12 rule 27): no empty drafts — invoice.service draftOnCompletion makes a draft only when
                                     #   something is billable, else stores encounters.no_charge_reason (free_follow_up / covered_by_plan; `waived` via POST
                                     #   /encounters/:id/no-charge, invoices:update) through invoice.repository.setNoCharge (the encounter module never writes it); re-completion
                                     #   recomputes (a visit-only draft with nothing to bill is cancelled as invoice.nothing_to_bill); the completion response carries the
                                     #   no-charge columns (its own audit entry records them) + billing_state; GET /billing/visits-to-invoice (not_invoiced since the billing
                                     #   migration / no_charge / stale_draft > 2 days); Today card field `billing_state`; client NoChargeDialog, VisitsToInvoicePanel
                                     #   (Invoices page `?view=visits`), visitBilling.ts (chips, derived state)
  # 023 (communication center, MVP v1.18 — see specs/023-communication-center/tasks.md): server modules message-template (CRUD, per-org
                                     #   bilingual defaults message-template.seed.ts, `message_templates:write` Owner/Admin), communication (settings: send window
                                     #   + six automations; communication.seed.ts seedOrganization — called by createOrganization, provisionAllOrganizations,
                                     #   scripts/seed.ts; communication.triggers.ts runTick(now) = confirmations, 24 h / 2 h reminders, invoice issued, overdue,
                                     #   follow-up, daily failed summary; communication.queue.ts schedulers `communication:tick` every minute + `communication:cleanup`;
                                     #   scripts/communication-tick.ts `--at <time>` runs one tick), message (render, recipient, preview / send / resend, patient history
                                     #   with the doctor's summary scope, branch log; message.queue.ts send worker: jobId = message id, 4 attempts, exponential backoff,
                                     #   queueAutomatic + dedup_key unique index), consent (GET/PUT /patients/:id/consent — §14 MarketingConsent brought forward),
                                     #   notification (stored, rendered in the reader's language; notification.listeners.ts on appointment events and manual-message
                                     #   failures; read notifications deleted after 90 days), webhook (public POST/GET /webhooks/whatsapp, HMAC-SHA256 signature —
                                     #   constitution 1.1.0 exception; mounted before express.json); shared/message-placeholders.ts (+ client mirror, fixture parity),
                                     #   message-status.ts (state machine), rate-limit.ts, appointment-events.ts + message-events.ts (seams), channels/ (meta-whatsapp,
                                     #   http-sms, smtp-email, log, memory under test, none — chosen by WHATSAPP_/SMS_/EMAIL_PROVIDER); utils/response textResponse;
                                     #   client: pages Messages (/messages, fullScope) / AdminCommunication (/admin/communication), components/messages/ (SendMessageDialog,
                                     #   ConsentCard, MessageHistory + MessageTable, MessagesTab = hub tab, MessageTemplateDialog, channels.ts, placeholders.ts, send.ts,
                                     #   messages-refresh.ts, useResendMessage), AlertsBell merges notifications; NavItem / RequirePermission `fullScope`; entry points:
                                     #   hub header *Message*, AppointmentDialog *Send reminder*, Invoice + BillingTab *Send payment reminder*, FollowUps row
  # 024 (segmentation + marketing consent, MVP v1.19 — see specs/024-segmentation-consent/tasks.md, decisions I1–I35 in spec.md): server modules
                                     #   segment (POST /segments/preview, GET /segments/options, CRUD with soft delete + partial unique lower(name), POST /:id/export CSV;
                                     #   segment.repository.ts = THE filter SQL compiler — Prisma.sql with every value bound, correlated subqueries only for the fields used;
                                     #   segment.service eligibility(candidate, channel) / candidatesIn / reachOf reused by campaigns (SC-008: preview = export = campaign);
                                     #   segment.export.ts 27 columns, SEGMENT_LIMITS read at call time), campaign (segmentCampaignRoutes /segments/:id/send-message[/preview]
                                     #   mounted before the segment router, behind requirePermissions(segmentation:write, messages:send); /campaigns list/detail/recipients/cancel;
                                     #   campaign.runner.ts runCampaignTick(now, { rate }) = start inside the marketing window → release ≤ CAMPAIGN_RATE_PER_MINUTE through
                                     #   messageService.queueCampaignMessage (dedup_key mkt:<patient>:<local date> = one marketing message a day) → complete + notifyCampaign;
                                     #   campaign.queue.ts scheduler `campaign:tick`; scripts/campaign-tick.ts --at <ISO>; CAMPAIGN_LIMITS read at call time);
                                     #   message module: queueCampaignMessage, send/preview refuse marketing templates, resend refuses campaign messages, worker skips
                                     #   withdrawn marketing / cancelled campaign, no failure notification for campaign messages; consent: marketing_method / _changed_at / _by,
                                     #   optOutByWhatsApp; webhook: incoming STOP / إيقاف replies + the Stop promotions button; communication settings: marketing window;
                                     #   shared/segment-filters.ts (17 fields, validateFilter — client mirror + fixture parity), campaign-status.ts (state machine), marketing.ts
                                     #   (stop words, opt-out line keys), csv.ts (toCsv + formula guard, re-exported by clinical-exchange), lock.ts (Redis tryLock / unlock);
                                     #   client: pages Segments / SegmentBuilder (/marketing/segments[/new|/:id]) / Campaigns / Campaign (/marketing/campaigns[/:id]) — nav.marketing,
                                     #   components/segments/ (filters mirror, describe, presets, conditions, ConditionRow, SegmentPreview, SegmentPatients, ExportSegmentButton,
                                     #   exportFile), components/campaigns/ (campaignStatus mirror, campaignForm, CampaignDialog, CampaignStatusBadge, RecipientsTable),
                                     #   components/patients/ConsentChoices (registration), components/messages/consent.ts (consent line rules), utils/download.ts saveBlob;
                                     #   kit Select takes option `group` (<optgroup>)
  # 025 (reporting dashboard, MVP v1.20 — see specs/025-reporting-dashboard/tasks.md, decisions I1–I37 in spec.md): server module report
                                     #   (read-only GET /reports/{dashboard,revenue,revenue/by-doctor,revenue/by-service,outstanding,appointments,no-shows,patients},
                                     #   all `reports:read`, scope all / financial (accountant: money only) / summary (doctor: own practice) narrowed or refused in
                                     #   report.service assertAllowed; report.repository.ts = `$queryRaw` TAGGED TEMPLATES only (local-day helpers localDay / instantIn);
                                     #   per-report assembly files report.{dashboard,revenue,outstanding,appointments,patients}.ts (no Prisma); report.csv.ts
                                     #   (`format=csv&part=…`, toCsv + csvNumber, ≤ 10 000 rows, audited `export`); caches via shared/cache.ts remember(…, { fresh }) —
                                     #   reports 10 min, dashboard 5 min invalidated by invalidateDashboard(branch) after appointment / visit / invoice / payment /
                                     #   credit-note / insurer-payment / patient writes; reportClock overridable by tests; imports appointment.today and
                                     #   billing.repository one way); shared/report-periods.ts (periods, grouping, comparison, rate, age buckets — client mirror +
                                     #   fixture parity), shared/attribution.ts (visit provider, else the plan's — also My income), shared/csv.ts csvNumber;
                                     #   permissions SCOPE_RANK financial = 2; visits are dated by the organisation's local day (encounter.service visitDay, I37);
                                     #   client: pages/Reports.tsx (/reports, tabs by scope Revenue / Patients / Appointments / Outstanding, filters in the address,
                                     #   Print), components/reports/ (RevenueTab, PatientsTab, AppointmentsTab, OutstandingTab, ReportFilters, ReportTotals, CsvButton,
                                     #   PrintReportButton, GeneratedAt, useReport, useFirstView, reportTabs, reportAddress, periods, format), kit
                                     #   components/ui/BarChart.tsx (+ chartScale, tokens --color-chart-1..3), components/dashboard/{TodayAtAGlance,FinanceDashboard,
                                     #   WelcomeDashboard,QuickLinks}, components/appointments/rebook.ts, reports/{BusinessReport,BusinessReportDocument,
                                     #   businessReportData}; scripts/seed-report-demo.ts (`npm run seed:report-demo`, development only, --dry-run); tests/reports/
  # 026 (pilot readiness, MVP v1.21 — see specs/026-pilot-readiness/tasks.md, decisions D1–D23 in spec.md, research R1–R32):
                                     #   src/app.ts order: requestContext → helmet → cors allowlist (CORS_ORIGINS) → i18n → webhooks (before express.json) →
                                     #   rate limits → body parsers (patient-imports' 8 MB parser mounted first) → access log → audit → health/ready → routes;
                                     #   src/server.ts: trust proxy (TRUST_PROXY), error-tracking init, graceful shutdown (server.close() drains ≤ 10s before
                                     #   the existing closes), the patient-import worker/scheduler; middleware/{request-context,security,rate-limit,
                                     #   access-log}.middleware.ts (NEW — requestContext: AsyncLocalStorage {requestId, organizationId?, userId?}; security:
                                     #   requireSameSiteRequest = origin/referer allowlist + X-Requested-With: clinic-web, else 403 cross_site_request;
                                     #   rate-limit: rateLimit({bucket,limit,window,key,failOpen}) factory on hitWindow; access-log: one JSON line per request);
                                     #   middleware/auth.middleware.ts: authenticate also checks auth:revoked-before:<user> against the JWT's iat_ms (401
                                     #   session_revoked), 503 if Redis is down; middleware/error.middleware.ts: 5xx answers carry a short `reference`,
                                     #   logged once at that reference so a user's report can be traced without any payload; utils/response.ts errorResponse
                                     #   carries `reference`; shared/{request-context,request-meta,cookies,deployment,weak-passwords,error-tracking}.ts (NEW —
                                     #   cookies: setSessionCookie/clearSessionCookie/readCookie for the HttpOnly/Secure/SameSite=Strict clinic_rt cookie
                                     #   scoped to /api/v1/auth; request-meta: clientIp trusts X-Forwarded-For only up to TRUST_PROXY hops; weak-passwords:
                                     #   ~200-entry list for bootstrap; error-tracking: lazy @sentry/node only when ERROR_TRACKING_DSN, beforeSend scrubs);
                                     #   shared/{rate-limit,cache,storage}.ts: hitWindow/peekWindow; cacheKey(orgId, ...) = every cache key org-prefixed
                                     #   (two-organisation test proves no cross-tenant cached read) + CACHE_BYPASS; storage(): S3FileStorage alongside
                                     #   LocalFileStorage by STORAGE_DRIVER (shipped — the "S3-compatible driver later" note in shared/storage.ts below is
                                     #   now the current state, not future work), downloads still stream through fileResponse (no pre-signed/public URLs);
                                     #   modules/auth/*: cookie transport, refresh rotation with a 20s grace + reuse detection (session_reused revokes every
                                     #   session), hashed Redis keys, revokeUser() called from modules/user/user.service.ts on deactivate/delete/password-set/
                                     #   reset/change-password; modules/dev/*: quick-login also sets the cookie; modules/client-error/* (NEW — routes/
                                     #   controller/service/validator, no repository/Prisma — writes only through the logger and error-tracking) mounted at
                                     #   /api/v1/client-errors; modules/patient/{patient.rules.ts (NEW — isIncomplete/detailsIncomplete), validator, service,
                                     #   repository}: previous_file_number, the incomplete flag on every patient shape (profile/list/search/card/appointment);
                                     #   modules/patient-import/* (NEW — preview/apply/discard/undo through patient-import.{service,repository,rows,queue}.ts,
                                     #   a resumable BullMQ job, patients:import permission); modules/report/{report.repository,report.patients,...}.ts:
                                     #   imported patients excluded from registrations, counted separately; config/permissions.ts + modules/audit/
                                     #   audit.registry.ts: patients:import, selfAudited entries; src/cli/{bootstrap,demo-clinic,storage-copy,verify-restore,
                                     #   communication-tick,campaign-tick}.ts (bootstrap/demo-clinic NEW, the tick CLIs moved from scripts/ — compiled into
                                     #   the API image as dist/cli/*.js; scripts/{communication-tick,campaign-tick}.ts stay as thin tsx wrappers); demo-clinic
                                     #   built through the real services end to end (patients/visits/plans/perio/invoices/payments/messages/segment/campaign),
                                     #   --reset wipes only the organisation's content (audit_logs is immutable — spec §17 — so the org itself is never
                                     #   deleted); scripts/{seed,seed-report-demo}.ts: assertNotProduction; scripts/{perf-data,perf-timing,
                                     #   check-migration-safety.mjs} (NEW — perf-data seeds a pilot-plus dataset, perf-timing measures p50/p95 against
                                     #   D14 budgets, check-migration-safety.mjs fails CI on a destructive migration without a `-- rollback-safe: reason`
                                     #   comment); tests/{auth,security,observability,isolation,storage,patient-imports,cli}/*.test.ts (NEW folders);
                                     #   tests/architecture/security.test.ts (NEW — unsafe SQL/HTML, open CORS, x-forwarded-for trust, cache-key tenancy,
                                     #   seed/demo production guards); tests/setup/{env.ts,global-setup.ts} read DATABASE_URL/REDIS_DB from the environment
                                     #   (CI shards). client: src/api/client.ts — access token in a module variable only (never storage), refresh via
                                     #   Web Locks + a BroadcastChannel so concurrent tabs share one refresh, 429/503/`reference` handling; src/api/
                                     #   {connection.ts,patient-imports.ts,client-errors.ts} (NEW); src/context/AuthContext.tsx + src/preferences/store.ts:
                                     #   no token/refresh_token/user in any browser storage, restored purely from the cookie via refresh on load; src/layout/
                                     #   ConnectionBanner.tsx (NEW, mounted in AppShell) — offline / service-restarting (retried 1-2-4-8-15s, clears on the
                                     #   first success, form values kept) / 429 / unexpected-with-reference, bilingual; src/components/help/{HelpTopic,
                                     #   HelpButton}.tsx + src/pages/Help.tsx (NEW, lazy /help, /help/:topicId) — i18next namespace `help`
                                     #   (public/locales/{en,ar}/help.json), helpTopics.ts (role + screen-pattern matching), Help button in TopHeader before
                                     #   the user menu; src/pages/PatientImport.tsx (NEW, /patients/import, RequirePermission patients:import) + components/
                                     #   patients/IncompleteBadge.tsx + the kit's ProgressBar primitive (NEW); src/components/ErrorBoundary.tsx shows a
                                     #   `reference` and reports once per crash. deploy/ (NEW, R20-R21): Caddyfile (TLS, CSP/HSTS, SPA fallback, 502/503/504
                                     #   → the bilingual maintenance page), compose.yaml (web/migrate/api/backup + local-services/local-s3 profiles —
                                     #   local-s3 runs `bitnamilegacy/minio`, not `minio/minio`, which lost anonymous Docker Hub pulls), compose.e2e.yaml,
                                     #   env.production.example, scripts/{deploy.sh,rollback.sh}, backup/{Dockerfile,backup.sh,restore.sh,crontab} (hourly
                                     #   `pg_dump` → `age`-encrypted → `rclone` off-site, heartbeat, retention; restore.sh runs verify-restore itself).
                                     #   e2e/ (NEW, R24): Playwright against the real built images — critical-path.spec.ts (the MVP §22 23-step journey)
                                     #   + arabic.spec.ts, global-setup.ts (bootstraps a fresh stack), helpers/{sign-in,cli,console-guard,i18n}.ts.
                                     #   .github/workflows/ci.yml (NEW, R23): lint-types, build, migrations (safety + drift), audit (npm audit), 3
                                     #   server-test shards + 4 client-test shards against real Postgres/Redis/MinIO, e2e, backup-restore (nightly and on master, runs rehearse-local.sh),
                                     #   publish (image build) — historical CI note; current PR checks and exact-SHA owner approval are mandatory.
                                     #   docs/operations/{deployment,go-live-checklist,first-day-setup,support,incident-response,backup-restore,
                                     #   release-rollback,pilot-exit}.md (NEW) + docs/audits/2026-10-security-review.md (NEW, D20).
  # 027 (platform core, MVP v1.22 §25 — see specs/027-platform-core/tasks.md): organisation required in every clinic-data look-up (isolation
                                     #   tests under tests/isolation, tenancy), tenant status (shared/tenant-status.ts statusOf/canWrite/JOB_STATUSES; middleware/
                                     #   tenant-status.middleware.ts inside authenticate: suspended = read-only, cancelled = Owner read-only; jobs skip non-active clinics),
                                     #   platform realm (modules/platform-{auth,admin,audit,tenant,support,health}, src/platform.router.ts mounted at /api/v1/platform
                                     #   before the clinic routers; own JWT secret/audience/cookie `clinic_prt`, TOTP second factor, step-up for risky actions, allowed-address
                                     #   list, config/platform-permissions.ts, tests/platform/{routes.fixture,matrix,audit}.test.ts must list every new route),
                                     #   per-clinic channels (modules/channel: sealed credentials via shared/secret-box.ts, channel.driver.ts driverForOrganization,
                                     #   Embedded Signup in channel.service.ts + channel.graph.ts, webhooks per endpoint token, message.fairness.ts send-queue priority),
                                     #   clinic creation from the console (platform-tenant.service provisionTenant, all-or-nothing by purge), usage (modules/usage, daily rows),
                                     #   cli/{platform-bootstrap,platform-reset-factor,rewrap-secrets}.ts. Workspaces: root package.json (client, admin, packages/*),
                                     #   `admin/` = operator console (port 5174, pages SignIn/FactorSetup/Overview/Tenants/Tenant/TenantCreate/StaffSearch/Health/AuditLog/
                                     #   Admins/MyAccount), `packages/ui` = @clinic/ui kit shared with client/; deploy/Caddyfile has two sites (app host + admin host).
  # 028 (platform commerce and growth, MVP v1.23 §25 part 2 + §26 part 1 — see specs/028-platform-commerce-growth/tasks.md): ROW-LEVEL SECURITY —
                                     #   every table carrying clinic data has forced tenant policies (`organization_id`, 30 child tables fill it from their parent in a
                                     #   BEFORE INSERT trigger); config/db.ts = the application client (`clinic_app`, runs each query in a transaction that sets
                                     #   `app.organization_id` from request-context `runAsOrganization`/`currentOrganizationId`), config/db-bypass.ts = the audited
                                     #   cross-organisation client (`clinic_bypass`, `DATABASE_BYPASS_URL`, allow-listed by tests/architecture/bypass-usage.test.ts),
                                     #   migrations run as the owner role (`DATABASE_MIGRATION_URL`); `npm run db:roles` (src/cli/db-roles.ts, prisma/roles.sql) creates
                                     #   the roles, `node dist/cli/rls-check.js` verifies the policies; jobs/workers/CLIs run each unit of work as its organisation.
                                     #   MODULES: config/modules.ts = the module list (23 as of 064; kinds essential / records / tool, specialty core / dentistry / dermatology, `moduleOf(resource)`), modules/entitlement
                                     #   (entitled = essential, or no live off-override and (live on-override, or plan ∩ specialties ∩ global flag) — P32; a role grant is
                                     #   dropped when its module is off; record modules keep read access, the rest answer 403 `errors.module_not_entitled`; login and
                                     #   `/auth/status` carry `modules`, `read_only_modules`, `features`, plan), modules/plan + plan-usage (catalogue, retire, stale-version
                                     #   edits, assignment history, `GET /plan`), modules/limit (guard on user / provider / branch / storage / monthly messages with
                                     #   `plan_limit_reached`, overrides with reason and expiry, once-a-month 80/100 % notices), modules/feature-flag (global + per-clinic),
                                     #   trials (modules/platform-tenant + `src/cli/trials-tick.ts`: daily job trial → past_due → suspended, notices, support-session and
                                     #   lead sweeps), modules/mfa (Owner/Admin second factor at sign-in: challenge, set-up, recovery codes, reset; `MFA_ENFORCE_PRIVILEGED`),
                                     #   operator passkeys (modules/platform-auth, WebAuthn via @simplewebauthn, `passkey_required` in modules/platform-settings),
                                     #   modules/support-access (clinic side: setting, approve / decline / end) + support sessions (read-only token, full only after an
                                     #   Owner approves, banner, both audit logs, deny list), modules/specialty (body regions, specialties with lifecycle, clinic
                                     #   `GET /specialties/mine`), modules/lead (leads, consents, events, demand + funnel views, merge / erase / export, daily anonymisation),
                                     #   modules/announcement (console CRUD, bell items in the reader's language, dismiss, critical bar via `/auth/status`);
                                     #   tests/platform/routes.fixture.ts must list every new route. client: useEntitlements, NotInPlanNotice, plan-refusal toast,
                                     #   /admin/plan, /admin/support-access, /factor-setup, sign-in code step, TenantStatusBanner + AnnouncementBanner; admin/: pages Plans,
                                     #   FeatureFlags, Specialties, Leads, Lead, Demand, Funnel, Announcements, Settings, SupportSessions, tenant tabs (Features, Plan & limits,
                                     #   Support), passkeys on MyAccount. New commands: `npm run db:roles`, `node dist/cli/trials-tick.js [--at <ISO>]`, `node dist/cli/rls-check.js`.
  # 029 (production observability, MVP v1.24 §3 O3–O4, §17 rule 10, §22 — see specs/029-production-observability/tasks.md): every line
                                     #   carries service/env/version (config/env.ts SERVICE_NAME/APP_VERSION/LOG_FORMAT/LOG_LEVEL, validated) and, in context,
                                     #   reference/user_id/organization_id/operator_id/support_session/origin_reference; shared/log/ (events.ts catalogue +
                                     #   logEvent, error-fields.ts, route.ts, outbound.ts timedCall, jobs.ts instrumentWorker/withJobContext/withOrigin,
                                     #   heartbeat.ts app.heartbeat, process.ts crash/rejection handlers); middleware/request-context.middleware.ts trusts an
                                     #   incoming X-Request-Id only behind TRUST_PROXY and a well-formed value; access-log.middleware.ts and error.middleware.ts
                                     #   use routeOf() (survives Express's baseUrl reset on error propagation) and errorFields(); utils/response.ts errorResponse
                                     #   logs `access.denied` once per 403; shared/redact.ts extended (R13 keys + value patterns, Luhn card check); the development
                                     #   log channel driver and shared/mailer.ts's "SMTP not configured" fallback fixed (no recipient/text ever logged, `kind`
                                     #   field on every Mail); modules/platform-health: POST /health/log-drill (`health:drill`, platform owner only, step-up,
                                     #   rate-limited, platform audit `health.log_drill`) + src/cli/log-drill.ts (`scripts/log-drill.ts` tsx wrapper); admin
                                     #   Health page *Run logging drill* button. deploy/ (NEW): compose.observability.yaml (self-hosted Grafana Loki + Alloy +
                                     #   Grafana, optional, `OBSERVABILITY=true` in deploy.sh), observability/ (loki.yaml, alloy.alloy, logs.caddy, Grafana
                                     #   provisioning/dashboards/alerting); docs/operations/logging.md = the runbook (schema, event catalogue, masking,
                                     #   alerts, retention, the gap audit appendix). tests/observability/*, tests/architecture/{logging,caddy-logging,
                                     #   observability-stack,alert-rules}.test.ts, tests/cli/log-drill.test.ts.
  # 030 (dark mode, MVP v1.25 §3 Theming Amendment T1–T6, §6 rule 9 `theme`, §25 PlatformAdmin.theme — see
                                     #   specs/030-dark-mode/tasks.md): packages/ui/styles/themes.css = @media screen { [data-theme='dark'] dark
                                     #   values + color-scheme; [data-theme='light'] the light values again for light islands } (print always light);
                                     #   tokens.css light corrections (text-faint, success, warning, compare-*) + new on-primary / control-border /
                                     #   backdrop; packages/ui/src/theme.ts (ThemeChoice, applyThemeChoice, startThemeSync, localStorage
                                     #   `clinic-ui.theme`), ThemeChoiceControl.tsx, lightIsland.ts (LIGHT_ISLAND + lightIslandClassName);
                                     #   packages/ui/theme/theme-init.js = pre-paint classic script copied to each app's public/ by
                                     #   copy-ui-assets.mjs, first in <head> (checkThemeInitFirst in the test-kit; CSP has no inline script);
                                     #   test-kit refuses text-/border-/…-white|black; tests: packages/ui/test/{themes,theme,theme-init,
                                     #   ThemeChoiceControl}.test.ts(x) (every colour token dark-valued or SAME_IN_BOTH_THEMES, island parity,
                                     #   WCAG pairs both themes). Clinic: `theme` preference (server user.constants + client store, setPreferenceSaving
                                     #   off in support sessions, setPreferenceLocally for other tabs), layout/ThemeSync.tsx (App root), UserMenu theme
                                     #   control, islands on ToothChart / PerioGraph / PerioHeatmap / Perio3DView / MicrobiologyCard radar /
                                     #   PerioResearch plots / QrExportModal (client/src/test/light-islands.test.tsx; the kit BarChart follows the theme since 2026-10-23), gallery Preview.
                                     #   Console: platform_admins.theme (enum UiTheme, migration 20261019100000_platform_admin_theme),
                                     #   PUT /platform/auth/me/theme (audit `auth.theme`), admin.theme on every admin payload, layout/ThemeMenu.tsx in
                                     #   the header, My account theme card. deploy/Caddyfile: /theme-init.js Cache-Control no-cache on both sites.
  # 031 (public site + self-service onboarding, MVP v1.26 §26 G14–G26, §6 rule 25 — see specs/031-public-site-onboarding/
                                     #   tasks.md): src/public.router.ts = `/api/public` (mounted in app.ts BEFORE the credentialed CORS; own CORS
                                     #   PUBLIC_SITE_URL + CLIENT_URL, no credentials; 32 KB JSON; GET /challenge); middleware/public.middleware.ts
                                     #   (publicAddressLimit 20/h, publicEventsLimit 300/h, publicContactLimit, requirePow); shared/pow.ts (HMAC-signed
                                     #   SHA-256 puzzle, Redis used-marker), shared/operating-countries.ts (SA/AE/KW/QA/BH/OM/EG/JO currency/timezone),
                                     #   shared/session-response.ts sendSignInResult (challenge as is, else refresh token → clinic_rt cookie);
                                     #   modules/public (reads cached 10 min under publicCatalogKey; specialty/demo requests → leadService
                                     #   .submitFromPublicSite; unsubscribe), modules/signup (pending_signups, 24 h e-mailed link, verify → tenantService
                                     #   .provisionTenant(input, null, { ownerPasswordHash, source: 'signup' }) trial + authService.signInAfterPasswordSet;
                                     #   GET /signup = terms version; SIGNUP_ENABLED), modules/site-event (allow-listed anonymous events, 13-month
                                     #   cleanup, visitorSteps for the funnel), modules/onboarding (GET /api/v1/onboarding + POST /hide, Organization
                                     #   Read; appointment.service marks first_appointment_at once), user invitations (user.invitation.ts Redis tokens
                                     #   `invite:<sha256>` 72 h; POST /users/invitations, /users/:id/invitation; POST /api/public/invitations/accept;
                                     #   status `invited` holds a plan seat, SETTABLE_USER_STATUSES excludes it); lead.funnel visitor_steps +
                                     #   minutes_to_first_appointment; trials-tick also sweeps expired pending sign-ups and old site events;
                                     #   pending_signups / site_events are RLS-exempt. client: api/client.ts `publicApi` instance, api/public.ts
                                     #   (+ @clinic/ui/pow solveChallenge), pages Signup (/signup ?s= ?lang=), SignupVerify, AcceptInvitation (/invite),
                                     #   components/dashboard/OnboardingChecklist, components/users/{InviteUserDialog,RolePicker}, utils/public-site.ts
                                     #   (VITE_PUBLIC_SITE_URL). admin: Funnel visitor steps. landing/ (Astro 7 static, React islands, i18n ar default
                                     #   + /en/, snapshot.mjs build-time registry snapshot with fallback, check-claims.mjs, track.ts + data-track
                                     #   attributes, CSP via Astro's hashed meta tag). deploy: web image builds landing → /srv/landing, Caddy third
                                     #   site {$PUBLIC_SITE_ADDRESS:localhost:8443}; runbook docs/operations/public-site.md.
  # 033 (landing experience, MVP v1.28 §26 G27–G32 — see specs/033-landing-experience/tasks.md): server — shared/cache.ts
                                     #   invalidatePublicCatalog() after every registry (specialty.service) and public-plan (plan.service) write;
                                     #   utils/response.ts publicCachedResponse (Cache-Control public, max-age=60, stale-while-revalidate=300; Express
                                     #   weak ETag → 304) on GET /api/public/specialties and /plans; specialty.constants.ts COVERAGE_KEYS (coverage
                                     #   line key → module) + BODY_ANCHORS, validator checks both, service rule: an included keyed line whose module is a
                                     #   specialty module must be in module_keys (400 errors.coverage_module_missing); specialty.controller bodyOf
                                     #   includeOptionals on patches (a null clears parent / anchor); specialty.seed.ts nine new regions with anchors,
                                     #   twelve *requested* specialties, keyed dental coverage — fills only null anchor_key / empty coverage on existing
                                     #   databases (repo fillRegionAnchor / fillCoverage); site-event EVENT_NAMES + body_zoom_out, workspace_card_opened,
                                     #   workspace_build_skipped, journey_back, PROP_KEYS + card/depth/skipped/stage, VISITOR_STEPS + explored /
                                     #   proof_completed; cli/demo/showcase.ts + demo-clinic --showcase --json (the tour's capture story). landing —
                                     #   styles/scene.css (stage tokens, the only colour values of the scenes), islands/{motion.ts (WAAPI + View
                                     #   Transitions, settles at once under reduced motion), registry.ts (useLiveRegistry: live read after first paint,
                                     #   4 s, shape check, snapshot fallback), scenes.ts (React.lazy chunks + prefetch on hover/focus/idle, not Save-Data;
                                     #   sceneOf by top-level family), explorer/{anatomy,regions,AnatomyRenderer (renderer seam),SvgAnatomy,LabelCard},
                                     #   BodyExplorer (body → head → mouth, button list = keyboard path, drawing dir=ltr), workspace/{workspace.ts (cards
                                     #   and "N workflows" from included coverage only), WorkspaceScene}, DentalArchScene, RegionScene, tour/screens.ts
                                     #   + Tour <picture> from src/data/screens.json with MockScreen fallback}; scripts/check-budget.mjs (home JS ≤ 90 KB,
                                     #   on-demand chunk ≤ 35 KB, chained into build), scripts/encode-screens.mjs (npm run screens:encode); e2e/screens/
                                     #   {stack.ts (clinic_system_capture, Redis DB 5, API 5056, app 5196), capture.config.ts, capture.spec.ts} —
                                     #   excluded from the e2e suite. admin — registry coverage-key (*Shown as*) and body-map anchor selects, *View on
                                     #   site* (utils/public-site.ts, VITE_PUBLIC_SITE_URL), Funnel visitor steps explored / proof_completed.
  # 032 (subscription billing, MVP v1.27 §25 part 3 rules B1–B20, §18 — see specs/032-subscription-billing/tasks.md,
                                     #   runbook docs/operations/billing.md): shared/subscription-math.ts (integer halalas, VAT half up, periods,
                                     #   proration, changeKind); shared/payments/ (gateway.ts = THE PaymentGateway port; sandbox.ts hosted page +
                                     #   tokens that encode their test behaviour; index.ts paymentGateway()/setPaymentGateway/gatewayNamed — `none`
                                     #   answers 503 payments_unavailable); shared/einvoicing/ (tlv.ts, chain.ts ICV/PIH/hash/QR, sandbox.ts
                                     #   setSandboxFailure, provider.ts port). modules/subscription (clinic realm, app client): repository
                                     #   (issueInChain = counter + `einvoice_chains` row FOR UPDATE), invoices (PINV/PCN numbering, issue, void rules,
                                     #   credit notes, downloadable), state (transitions → tenantService.moveStatus cause payment_failed, never out of
                                     #   an operator suspension; subscription_events; revenue_movements), service (GET/checkout/pay/payment status/
                                     #   preview-change/change/unschedule/cancel/resume/card/invoice + applyGatewayResult + run steps renew/
                                     #   retryCharge/endGrace/warnGraceEnding/markOverdue/remindExpiringCard/retryEInvoice), operator (finance actions
                                     #   in the clinic's context), notices (bell + e-mail, Redis-claimed once). /api/v1/subscription = Subscription
                                     #   Read/Manage (Owner only, essential core.admin, permission data step 20261020110000), support sessions denied
                                     #   writes, checkout/pay/card are tenant-status READ_LIKE_WRITES. modules/billing-webhook: POST
                                     #   /api/v1/webhooks/payments/:provider (raw body, mounted before the WhatsApp webhook router; signature first,
                                     #   gateway_events once per (provider,event_id), payment re-read) + the sandbox page GET/POST
                                     #   /webhooks/payments/sandbox/pay/:session (utils/response htmlResponse + redirectResponse). modules/
                                     #   platform-billing (bypass reads): console routes /platform/subscriptions, /tenants/:id/subscription,
                                     #   /platform-invoices, /platform-payments/:id/refund (step-up), /revenue[/export] (billing:* / revenue:*);
                                     #   platform-billing.run.ts runBillingTick (Redis lock) + platform-billing.queue.ts `billing:tick` hourly +
                                     #   src/cli/billing-tick.ts; platform-billing.revenue.ts (R11 figures). Client: pages/Subscription.tsx
                                     #   (/admin/subscription), components/subscription/*, reports/PlatformInvoiceReport.tsx (vector QR), account
                                     #   menu + banner *Choose a plan* / *Pay now*. Console: Subscriptions, Subscription, PlatformInvoices,
                                     #   PlatformInvoice, Revenue, tenant *Subscription* tab, components/billing/BillingDialog (reason 3–300).
                                     #   Placeholders: real gateway (D7), ZATCA onboarding, SELLER_*, prices (D4) — docs/todo-later.md.
  # 034 (tenant data lifecycle and domains, MVP v1.30 §25 part 4 rules L1–L20, §6 rule 27 — see
                                     #   specs/034-tenant-lifecycle-domains/tasks.md, runbook docs/operations/tenant-lifecycle.md): organisation status
                                     #   `deleted` (terminal; shared/tenant-status.ts — a missing organisation reads as deleted; 403 organization_deleted);
                                     #   shared/tar.ts (streaming ustar + PAX writer), shared/tenant-tables.ts (EVERY model with organization_id classified
                                     #   KEEP / DELETE / NOT_EXPORTED — tests/architecture/tenant-tables.test.ts fails on a new unclassified table;
                                     #   deletionOrder() children-first on required links, optionalLinksToClear()), shared/tenant-hosts.ts (host →
                                     #   organisation by slug / former slug / active custom domain, cached 60 s, invalidateHosts), shared/app-url.ts
                                     #   appUrlFor (mail links on the clinic's address), middleware/security.middleware.ts async isAllowedOrigin (tenant
                                     #   origins allowed); modules/lifecycle (queue `tenant-lifecycle`, scheduler `platform:lifecycle` 01:40,
                                     #   registerLifecycleStep / runLifecycle, notifyClinic bell + e-mail with a Redis claim; lifecycle.steps.ts imports the
                                     #   self-registering services — imported by server.ts and src/cli/lifecycle-tick.ts only); modules/tenant-export
                                     #   (/tenant-exports: Owner, one active, 3/24 h, background tar.gz of data/*.json + csv/*.csv + files/ + manifest,
                                     #   single-use 5-minute download token, 24 h expiry, archive removed after 7 days); modules/tenant-deletion
                                     #   (/tenant-deletion confirm/withdraw by the Owner with the slug and a copy; schedule/cancel from the console; runner =
                                     #   files → links → delete order → anonymise users + branches → tombstone, `step` checkpoints, resumable; reminders
                                     #   30/7/1; platform-tenant.service moveStatus cancels on reactivation); modules/data-request (/data-requests PDPL
                                     #   register: due 30 days, one 30-day extension, refusal needs a reason, events, reminders 7 days before + overdue);
                                     #   modules/tenant-address (GET/PUT /organization/address: slug rules, reserved words, once a day, former names in
                                     #   organization_slug_history); modules/tenant-host (public /api/public/tenant-host + /tenant-logo/:slug); auth hand-over
                                     #   (modules/auth/auth.handoff.ts: a sign-in on another clinic's address answers { handoff: { url } } — no cookie —
                                     #   POST /auth/handoff/redeem on the right address; refresh from a foreign address 401 wrong_host); modules/tenant-domain
                                     #   (/domains: module org.custom_domains, TXT _clinic-verify.<host> via tenant-domain.dns.ts setTxtResolver seam, daily
                                     #   re-check, 3 failures → disabled + notice); src/internal.router.ts GET /internal/tls-ask (Caddy on-demand TLS ask,
                                     #   TLS_ASK_TOKEN); modules/platform-lifecycle (bypass reads + console routes /platform/tenants/:id/data|exports|deletion|
                                     #   domains/:domainId/disable, /platform/restore-drills). Client: pages ClinicData, DataRequests, AddressDomains,
                                     #   AuthHandoff (/auth/handoff), hooks/useTenantHost (sign-in branding, former-name redirect, unknown-address page),
                                     #   api/lifecycle.ts. Console: components/tenant/DataTab (*Data* tab), components/RestoreDrillsCard (Health).
                                     #   deploy/Caddyfile: (clinic_app) snippet on {$SITE_ADDRESS} and a catch-all `https://` site with on-demand TLS;
                                     #   /internal/* 404 on public sites. New command: `node dist/cli/lifecycle-tick.js [--at <ISO>]`.
                                     #   Placeholders: TENANT_RETENTION_DAYS (D10), org.custom_domains on Enterprise (D9), PDPL wording — docs/todo-later.md.
  # 035 (identity and memberships, MVP v1.31 §6 Identity entity, rules 28–33 — see specs/035-identity-memberships/tasks.md,
                                     #   runbook docs/operations/identity.md): table `identities` (platform-level, no RLS; REVOKEd from clinic_app —
                                     #   prisma/roles.sql + cli/db-roles.ts repeat it) holds the person's e-mail, password, second factor, lock-out,
                                     #   last membership; `users` = memberships (`identity_id`, e-mail unique per organisation, old sign-in columns
                                     #   unread); DB trigger `users_identity_fill` makes the person for a staff row created without one (same id —
                                     #   keeps sealed TOTP AAD `user:<identity_id>:totp`); modules/identity (identity.repository.ts = bypass,
                                     #   allow-listed; identity.service pickMembership / isOpenable / choiceOf / anonymiseIfOrphan); auth: sign-in
                                     #   proves the identity (provePassword, lock-out keyed by identity id) then pickMembership → signIn or the chooser
                                     #   `{ choose: { token, memberships } }` (auth.choose.ts, 5 min single use) → POST /auth/choose; GET
                                     #   /auth/memberships, POST /auth/switch (refresh session `factor` flag carries a proven factor); revokeIdentity on
                                     #   password change/reset; mfa factor on the identity (reset refuses a shared factor — factor_shared; console
                                     #   POST /platform/identities/:id/factor/reset); invitations of a known e-mail = pending membership accepted with the
                                     #   existing password (GET /api/public/invitations/:token); PUT /users/me/sign-in-email; staff create refused for a
                                     #   known person (identity_exists), clinic e-mail/password edits refused when shared (email_shared / account_shared).
                                     #   Client: components/auth/{ClinicChooser,SwitchClinicDialog,SignInEmailForm}, Login choose step, UserMenu *Switch
                                     #   clinic*, AcceptInvitation existing-account form. Console: StaffSearch people in several clinics + shared factor
                                     #   reset. New commands: `node dist/cli/identity-check.js [--json]`; rollback prisma/rollback/20261022100000_identity_memberships.sql.
  # 036 (landing body figure, MVP v1.32 §26 G33–G34 — see specs/036-landing-body-figure/tasks.md): landing only —
                                     #   explorer/anatomy.ts layered figure (outline, generated SKELETON, organs with `part` per anchor + `hit` targets
                                     #   ≥ 033, bboxOf, ORGAN_DETAILS), SvgAnatomy layers + `layer` prop (AnatomyRenderer AnatomyLayer), BodyExplorer
                                     #   kit SegmentedControl *Skin / Skeleton / Organs*, scene.css bone/organ tokens + heartbeat/breath (no-preference
                                     #   only, 5 s opening window), check-budget BodyExplorer chunk ≤ 15 KB; tests anatomy / explorer / scene.
  # 037 (reception decisions, MVP v1.33 §12 rules 28–32, §7 rule 13, §8 rule 21 — see specs/037-reception-decisions/tasks.md):
                                     #   invoices.appointment_id = the check-in invoice (POST /appointments/:appointmentId/invoice in invoice.routes
                                     #   appointmentInvoiceRoutes, mounted before the appointments router; one live per appointment, partial unique index);
                                     #   encounterLines skips the consultation after it; billing state / visits-to-invoice / Today `invoice` count it;
                                     #   card fields `checkin_invoice` + `consultation_fee` (invoice.hooks, encounter.visit-category boardCategories);
                                     #   attribution encounter → plan → appointment (shared/attribution.ts + report.repository ATTRIBUTED); doctors'
                                     #   summary scope = attributedTo; `invoices:discount` + organizations.max_discount_pct (invoice.service discountRights);
                                     #   patients.national_id_type, an insurance coverage needs the ID (patient.coverage.service identityFor). Client:
                                     #   TodayCard *Check in and pay* + chip, WalkInCheckInDialog (patient step, fee, onPay), WaitingList *Walk-in*,
                                     #   AddPatient *Register and check in* (?walk_in=1), PaymentDialog discount, PatientForm identity, CoverageDialog ID.
  # 038 (dermatology module — the second specialty, in beta, MVP v1.34 §27 DM1–DM11 — see specs/038-dermatology-module/tasks.md):
                                     #   module `derm.chart` (records, specialty `dermatology`), resource `derm_chart` read / write / observe (assistant:
                                     #   read + observe); six tables derm_lesions / _observations / _lesion_photos / _biopsies / _procedure_settings /
                                     #   _photo_consents under forced RLS (migration 20261023120000_dermatology_module + data steps: grants, every plan +=
                                     #   derm.chart, flag, registry requested → beta guarded); shared/specialty-seeders.ts registerSpecialtySeeder /
                                     #   runSpecialtySeeders — specialty.service seedHeldSpecialties runs a specialty's insert-only starter content after
                                     #   the console's assignment, after provisionTenant and at boot (derm.seed.ts: ~80 catalogue entries `derm:*` through
                                     #   clinicalCatalogService.seedEntries, 16 services with `specialty = dermatology` through
                                     #   serviceService.seedOrganizationServiceList — no service code, it is unique per organisation); modules/derm
                                     #   (BODY_SITES = BAD codes with views + side; lesion numbers via nextSequenceTx `derm_lesion:<patient>`; DM5 flag =
                                     #   any ABCDE yes or ≥ 6 mm on the newest observation + manual clinical_concern; photographs only through
                                     #   documentService.upload (category `photo`) behind the photo consent / verbal consent, self-audited; biopsy state
                                     #   machine with compare-and-set, follow-up kind `biopsy` until the patient is told (rows only for derm readers),
                                     #   alert `biopsy_overdue` after 14 days for the recorder + Owners/Admins; summary key `skin`; timeline type `derm`;
                                     #   report kinds skin_summary / photo_consent). Client: components/derm/ (bodySites.ts mirror, BodyMap, LesionDialog,
                                     #   LesionList, LesionPanel, ObservationDialog, PhotoUploadDialog, CompareDialog, BiopsyDialogs, PhotoConsent,
                                     #   DermSettingsSection in ProcedureDialog, SkinWorkspace lazy in the hub *Skin* tab and the visit *Skin* step),
                                     #   reports/{SkinSummaryReport,PhotoConsentReport}, FollowUps biopsy rows, hub header skin chip. Console: coverage keys
                                     #   skin_map / lesion_photos / biopsies. Landing: fallback row in beta. Owner items: the specialty choice itself,
                                     #   catalogue clinical review, plan packaging, beta → available walk — docs/todo-later.md *038*.
  # 039 (payment before the waiting room, MVP v1.35 §8 rule 22, §12 rule 33 — see specs/039-payment-before-waiting-room/tasks.md):
                                     #   AppointmentStatus `awaiting_payment` (own migration 20261023130000) + organizations.checkin_payment_required (default
                                     #   true) / checkin_payment_rule (full_share | any_amount) + appointments.unpaid_admission_reason (20261023150000);
                                     #   shared/checkin-payment.ts = the check-in gate seam (billing registers invoiceService.checkInPaymentDue in
                                     #   invoice.hooks.ts; a CLI without billing hooks checks in as before); billing-math checkInPaymentSatisfied (client
                                     #   mirror + fixture); invoiceService.admitIfPaid after createPayment / issueInvoice → appointmentService.admitAfterPayment
                                     #   (audited `appointment.admitted_paid:INV-…`); POST /appointments/:id/admit-unpaid (Appointments Update, reason 3–300).
                                     #   Client: todayGroups *awaiting_payment* group (shown only when not empty), TodayCard / AppointmentDialog *Take payment*
                                     #   + AdmitUnpaidDialog, offersCheckIn, checkIn.ts toast key, WalkInCheckInDialog locked box, AdminBillingSettings toggle + rule.
  # 040 (text suggestions, MVP v1.36 §3 *Text Suggestions Amendment* S1–S10 — see specs/040-text-suggestions/plan.md for the
                                     #   field → context map): table text_suggestions (forced RLS; migration 20261023140000_text_suggestions + grants data
                                     #   step), resource `text_suggestions` read (all roles, own personal rows) / write (Owner, Admin; clinic-wide rows) in
                                     #   the essential core.encounters; modules/text-suggestion (list + folded `q`, /manage, create / update / soft delete,
                                     #   text-suggestion.seed.ts bilingual starter set seeded insert-only by seed_key in createOrganization / provisionTenant
                                     #   / provisionAllOrganizations / scripts/seed.ts). Client: components/text-suggestions/ — SuggestedTextarea (kit
                                     #   Textarea + `labelAction`, a new optional kit FormField `action` slot) on every long text field, SuggestionsDialog in
                                     #   a portal, insertText.ts (S5); pages/AdminTextSuggestions (/admin/text-suggestions, Administration nav, help topic).
  # 041 (waiting-room table, MVP v1.40 §8 rules 24–27 — see specs/041-waiting-room-table/): the day's arrived patients as a table ordered by a daily ticket per branch,
                                     #   an actions column, *Call patient* in the Owner's call mode (table only / sound / sound and the hall screen), cards behind a Table / Cards switch. Server
                                     #   appointment.calls.ts; client components/appointments/WaitingTable, components/branches/CallModeCard, pages/WaitingDisplay (hall-screen links came with 044).
  # 042 = the production readiness audit of 2026-10-25 (docs/audits/2026-10-25-production-readiness/, no build); its waves became 043 onward.
  # 043 (pilot blockers — Wave 0 of the 2026-10-25 production readiness audit, MVP v1.41 — see specs/043-pilot-blockers/,
                                     #   docs/audits/2026-10-25-production-readiness/): deploy/backup/Dockerfile.dockerignore = an allow-list
                                     #   (BuildKit reads it instead of the root .dockerignore, which drops server/ — the backup image could not
                                     #   build); every ignore file keeps **/.env* and archives out (tests/architecture/docker-context.test.ts:
                                     #   every COPY survives its ignore file); deploy.sh builds the backup image before migrating and aborts when
                                     #   it fails or the service is not running before the API; backup.sh dumps with pg_dump --snapshot of a
                                     #   psql repeatable-read session and counts the manifest in it; both scripts pass URLs through libpq_url
                                     #   (drops Prisma's ?schema=public, which libpq refuses); restore.sh refuses a non-empty target
                                     #   (--force), the live database always and clinic_app/clinic_bypass as the restoring role, restores
                                     #   --no-owner --no-privileges, then db-roles → rls-check as clinic_app → verify-restore as clinic_bypass
                                     #   with UPLOAD_DIR=--files (default /uploads); `bash deploy/backup/rehearse-local.sh` rehearses it all on
                                     #   disposable containers (REHEARSAL_BACKUP_SH / REHEARSAL_RESTORE_SH run older scripts). Express 5.3
                                     #   (body-parser 2.4), multer 2.5, nodemailer 10.2. BACKUP_HEARTBEAT_URL required when APP_ENV=production;
                                     #   app.heartbeat carries disk_free_pct (read in the background), new event health.not_ready; Grafana rules
                                     #   obs-backup-failed / obs-backup-missing / obs-disk-low / obs-not-ready. identity-check reads through
                                     #   DATABASE_BYPASS_URL (else DATABASE_MIGRATION_URL). Client: every stored tooth shown or printed through
                                     #   toothLabelOf / toothWithSurfacesOf (teeth.ts; client architecture test refuses raw tooth_number text),
                                     #   printLabelMode (Palmer prints as FDI — Cairo has no brackets) + ReportDocument `notation` line,
                                     #   reports/builders perioReadingLines, InvoiceLineDialog uses ToothNumberInput; medical_notes alert in
                                     #   PatientHubHeader / OverviewTab / PatientStrip (encounter alerts.medical_notes, stripPatient) and the
                                     #   PatientForm *Medical notes* textarea. Ten runbook fixes in docs/operations/.
  # 044 (launch blockers — Wave 1 of the 2026-10-25 audit, MVP v1.42 — see specs/044-launch-blockers/): TEN-01 hall-screen links —
                                     #   table waiting_displays (forced RLS; tenant-tables DELETE + NOT_EXPORTED), modules/waiting-display
                                     #   (/branches/:branchId/displays, Branches Write, self-audited `waiting_display`; key
                                     #   `<org>.<id>.<secret>`, sha-256 stored, identify() under runAsOrganization — no bypass;
                                     #   waiting-display.auth.ts authenticateDisplay = `Authorization: Display <key>`, registered on
                                     #   GET /appointments/calls BEFORE router.use(authenticate), next('route') otherwise; appointment.calls.ts
                                     #   displayCallsFeed). Client: api/client.ts displayApi (no credentials), pages/WaitingDisplay (key from
                                     #   #key=, kept in localStorage, dropped from the address; AuthContext skips its restore there),
                                     #   components/branches/HallScreens in CallModeCard. MSG-01/02/06: channel.service requires a manual Meta
                                     #   number's app_secret, webhookOf(row) in the PUT answer + step-up GET /platform/tenants/:id/channels/
                                     #   :channel/webhook (channels:write); webhook.service shared route on with META_APP_SECRET, handshake with
                                     #   META_WEBHOOK_VERIFY_TOKEN (all four META_* or none — env.ts), tenant route = its organisation only,
                                     #   invalid_signature recorded via shared/platform-errors.ts; console ChannelWebhookDialog. FIN-01/02:
                                     #   platform_invoices.paid_by_payment_id (migration 20261026120000 + backfill), repo.settleAndMarkPaid
                                     #   (payment + invoice in one transaction); subscription.service applyPayment (idempotent: paid /
                                     #   already / refunded) + paidEffects + applyReceived (checkout, pay, chargeOpenInvoice, redelivered
                                     #   callbacks — 409 payment_already_received) + settleAndApply; upgrade charge without an answer = 409
                                     #   payment_outcome_unknown, resolveOpenUpgrades resumes it under the same key/amount/card/description;
                                     #   state.applyUpgrade compare-and-set; billing run first steps reconcilePayment (a month back, not the
                                     #   last 10 min) and resumeUpgrade (result reconciled / refunded / upgrades_resumed). FIN-03: env
                                     #   ALLOW_SANDBOX_EINVOICING + seller placeholder refusals, einvoice_provider (migration 20261026100000),
                                     #   PlatformInvoiceReport *Test document* title. OPS: Grafana obs-tls-failing / obs-queue-backlog, contact
                                     #   point owner-webhook (GRAFANA_ALERT_WEBHOOK_URL), heartbeat queue_waiting_max; ci.yml hardened (still
                                     #   off). e2e: reception.spec.ts + account.spec.ts (project `journeys` after `platform`), factor secrets
                                     #   and recovery codes in e2e/.auth/factors.json, compose.e2e.yaml PUBLIC_SITE_ADDRESS=http://site.localhost
                                     #   (the localhost:8443 default made Caddy redirect plain-HTTP localhost — the stack never got ready).
  # 045 (three-decimal currencies, MVP v1.43 §12 rule 36, §19 — audit FIN-04; see specs/045-three-decimal-currencies/):
                                     #   migration 20261027100000_money_three_decimals widens the 42 clinic money columns to numeric(13,3)
                                     #   (tests/migrations/money-three-decimals.test.ts = every other numeric column listed with its reason);
                                     #   shared/currency-units.ts (minorDigits / toMinor / fromMinor / formatAmount / hasAtMostDigits; client mirror
                                     #   utils/currencyUnits.ts + moneyStep; fixture currency-units.json in both); shared/currency-context.ts = the
                                     #   clinic's digits in the request context: setOrganizationLoader (request-context.ts loadOrganizationContext,
                                     #   called by authenticate, the console's tenant scope and runAsOrganization), cached 5 min under
                                     #   cache.ts currencyKey, currencyChanged() on a Billing settings / organisation currency change; clinicDigits /
                                     #   toUnits / fromUnits / amount / zero — a clinic context without loaded digits throws under test. billing-math
                                     #   stays unit-agnostic (callers convert with toUnits); shared/money.ts follows the context; validation.ts
                                     #   clinicMoney (clinic routes) vs moneyBody (platform, two decimals); segment filters take { moneyDigits },
                                     #   segment SQL rounds to clinicDigits(); message placeholders format by currency. tests/architecture/money-digits.test.ts
                                     #   refuses toCents / fromCents / '0.00' / toFixed(2) / numeric(1x,2) under the clinic money modules (client twin
                                     #   client/src/test/money-digits.test.ts). A null currency (no row yet) is never cached (cache.ts forget);
                                     #   currencyChanged drops all of the clinic's cached answers; console requests load digits in
                                     #   authenticatePlatform; a percentage discount keeps two decimals (invoice.service). Client:
                                     #   hooks/useCurrency (currency, digits, step, zero, fixed), formatMoney by the currency's digits, every money
                                     #   input step={units.step} (PERCENT_STEP for a percentage), plainAmount for typed procedure amounts,
                                     #   refundableOf(payment, digits), DescribeLookups.moneyDigits. Platform billing stays SAR.
  # 046 (reception and visit decisions — audit Wave 2 CLN-03 / CLN-12 / CLN-14, MVP v1.44 §8 rules 28–31, §9 rule 25 — see
                                     #   specs/046-reception-visit-decisions/): migration 20261027200000_reception_decisions (appointments.early_from_date,
                                     #   encounters.reopened_at / reopened_by → users). appointment.service transition: check-in on another day needs { early }
                                     #   (409 appointment.not_today) → todaysSlot (current minute, its duration, room + ticket cleared, early_from_date) in the
                                     #   arrival's own write; the check-in gate seam takes `force` (invoice.service checkInPaymentDue ignores the clinic setting
                                     #   and the booked date); admitUnpaid refuses early_from_date; no-show before its start needs { early }; undoNoShow +
                                     #   repo.undoNoShow / updateLocked noShowUndoneOf lower no_show_count (floor 0); a date move clears ticket_number (rule 31).
                                     #   reopenEncounter no longer moves the appointment (ENCOUNTER_SOURCES.in_progress = checked_in only); timeline item `edited`.
                                     #   Bulk: appointment.service bulkReschedule (full scope, booking checks per row incl. this run's slots, preview, own
                                     #   transaction + audit `appointment.bulk_reschedule:n/m` each; route unaudited in the registry) + appointment.bulk.ts
                                     #   runBulkReschedule (Messages Send for notify, messageService.sendFirstAvailable — skips the per-user minute limit — and
                                     #   emitBulkAppointmentEvent → notification.listeners onBulkAppointmentEvent, one notice per doctor). Client:
                                     #   EarlyActionConfirm (AppointmentDialog + useTodayActions), Undo no-show, EditedMark (visit page, VisitsTab,
                                     #   PatientVisitHistory, TimelineTab), CalendarGrid columnAction → BulkRescheduleDialog (Appointments day view by doctor).
  # 047 (branch access — audit Wave 2 TEN-02, MVP v1.45 §6 rule 35 — see specs/047-branch-access/): table user_branches
                                     #   (forced RLS, migration 20261027210000_branch_access backfills each member's default branch + permission branches:access_all
                                     #   → Owner/Admin/Accountant; tenant-tables DELETE). shared/request-context branchAccess {active, allowed: 'all' | ids} set by
                                     #   authenticate from branch.service resolveBranchAccess (user_branches + role grant read per request; `X-Branch-Id` header
                                     #   picks the active one, else the default; req.user.branch_id = active). branch.service worksIn(id) / allowedBranchIds() /
                                     #   branchInScope (refuses a branch not worked in, 404 branch_not_found) / listBranches (only theirs) / checkMemberBranches +
                                     #   setMemberBranches / memberBranchList (login payload `branches`) / branchMemberIds (daily failed summary). Actions by id:
                                     #   getAppointmentForAction, getEncounterForAction, invoice/payment/credit/waitlist worksIn → 404. Lists: invoice/payment
                                     #   branch_ids unless patient_id; appointment/encounter/plan lists with patient_id = every branch; patient list + search
                                     #   clinic-wide (patientBranch, cache key 'all'). Users: branch_ids on create/update (toPublic `branch_ids`; a moved default
                                     #   replaces the old one). Client: context/activeBranch.ts (withActiveBranch on login/restore, chooseActiveBranch, localStorage
                                     #   `clinic.active_branch:<user>`), api/client setActiveBranchHeader, layout/BranchSwitcher (TopHeader, ≥ 2 branches), AppShell
                                     #   keys the page by the active branch, UserDetailsDialog *Branches* + *Default branch*, PatientsList without a branch filter.
  # 048 (registration polish — the clinic's feedback of 2026-10-27, MVP v1.46 §7 rows + rules 12 / 15, §8 rule 18, §21 Patient 6–7 —
                                     #   see specs/048-registration-polish/; no migration): kit PersonFigure({ gender: 'male' | 'female' }) exported from
                                     #   Avatar.tsx (gallery section); client components/patients/gender.tsx GENDERS + genderOptions(t) (figure icon on the
                                     #   SegmentedControl options of PatientForm and QuickPatientDialog — the latter `required`, no allowDeselect); ImageAvatar
                                     #   keeps `gender` (figure without / while loading / unreadable photo), passed by PatientHubHeader (full + condensed),
                                     #   PatientCard, PatientSearchBox, HeaderPatientSearch and PhotoPicker `gender` (PatientForm values.gender); staff pass none.
                                     #   Birth date: `max={localToday()}` + form-values isAfterToday → add_patient.dob_future before any request. Server:
                                     #   patient.rules checkDateOfBirth(value, field, required, today) compares isoDate(date) with the clinic's day;
                                     #   patient.coverage.service organizationToday(org, now = new Date()); patient.service assertBirthDateNotAfterToday in
                                     #   createPatient / updatePatient (trailing `now`); the validator keeps a coarse notAfterUtcTomorrow; import:
                                     #   findBranchOfOrg selects organization.timezone, RowCheckOptions.today, previewImport(input, actor, now). Arabic:
                                     #   «غرفة الانتظار» → «قائمة الانتظار» (topbar.queue_title «قائمة انتظار اليوم»), server waitlist messages «قائمة انتظار
                                     #   الحجز»; guards tests/locales/waiting-terms.test.ts + client test/locales.waiting-terms.test.ts.
  # 049 (setup readiness — owner request and decisions 2026-10-28, D1 = A; MVP v1.47 §5 *Setup Readiness Amendment* SR1–SR9 — see
                                     #   specs/049-setup-readiness/): migration 20261029100000_setup_readiness (organizations default fees NULLable, no
                                     #   default — NULL = not set, 0 = free; + billing_confirmed_at; pending_signups.owner_is_provider; per-organisation
                                     #   data step: default 0 → NULL, confirmation = earliest billing_settings audit row / issued invoice / payment;
                                     #   rollback prisma/rollback/20261029100000_setup_readiness.sql). billing-math consultationFee → number | null
                                     #   (client mirror + fixture); invoice.service feeFor (the one rule-14 read), setupRequired (shared/errors.ts: 409
                                     #   { code: 'setup_required', item: consultation_fees | billing, provider_id?, path }, message setup.* naming the
                                     #   provider; utils/response logs setup.action_refused) thrown by checkInPaymentDue, walkInVisitPaymentDue,
                                     #   assertWalkInFeeSet (new seam in shared/checkin-payment.ts, called by appointment.service walkInCheckIn before
                                     #   createLocked), invoiceForAppointment and issueInvoice (billing_confirmed_at; assertConsultationDecided) —
                                     #   only with core.billing; encounterLines feeUnset → no free_follow_up; ConsultationState fee_not_set; Today
                                     #   card field fee_missing + consultation_fee null; billing-settings first save stamps billing_confirmed_at, empty
                                     #   defaults never sent / cleared, invited providers listed. onboarding: items provider / consultation_fees /
                                     #   billing / hours (required, with blocks + missing) then recommended; ready; hidden only while ready; every
                                     #   clinic. Provisioning: owner.is_provider (console validator + TenantCreate checkbox), signup owner_is_provider,
                                     #   bootstrap --owner-is-provider. Client: components/setup/{setupSignal,useSetupState}, layout/{SetupBanner,
                                     #   SetupRefusal} in AppShell, api/client SETUP_REQUIRED_EVENT + isSetupRefusal, OnboardingChecklist (Finish
                                     #   setup, *I treat patients myself*), AdminBillingSettings Not set / ?provider=, useTodayActions *Fee not set*
                                     #   + *Set the fee*, WalkInCheckInDialog notice, VisitServicesCard fee_not_set, Signup question, Help
                                     #   finish_setup. Tests: the shared test clinic is set up (tests/setup/auth.ts setUpBilling;
                                     #   seedOrgBranchAdmin({ setup: false }) for the unset one).
  # 050 (reception money — the dentist's feedback of 2026-10-27, owner decisions 2026-10-28 D1–D6; MVP v1.48 §12 rules 22, 25,
                                     #   37, §20 — see specs/050-reception-money/): §20 new pair `income:read` (Owner, Admin, Accountant all; Doctor
                                     #   own; never Receptionist / Assistant; module core.billing) gates GET /billing/provider-income, GET
                                     #   /insurance-companies/:id/receivables and GET /insurer-payments (POST /insurer-payments stays Invoices Update);
                                     #   the Receptionist's Payments Read is `own`. Controllers map the grant scope explicitly — only `all` reads
                                     #   everyone's (billing / insurer-payment / payment `scopeOf` → 'all' | 'self'; before 050 every scope but
                                     #   `summary` read as all). GET /payments under a narrower scope adds `own_receiver` (ANDed with received_by)
                                     #   unless patient_id / invoice_id is named; the cash summary under it = own rows, by_receiver = self.
                                     #   GET /billing/collections (Payments Read; date, branch_id, received_by) = billing.service collections():
                                     #   rows by created_at in the clinic's local day (startOfDayInZone), branchInScope, (a) other → 403, full → any
                                     #   member (unknown 404); by_method + count, cash_to_hand_over, invoice_count, back_dated, recorded_time; no
                                     #   audit. Migration 20261029110000_reception_money (index payments (organization_id, received_by, created_at);
                                     #   per-organisation data steps: income:read to system Owner/Admin/Accountant all + Doctor own, custom roles
                                     #   with invoices:read at the matching scope, system Receptionist payments:read all → own; rollback
                                     #   prisma/rollback/20261029110000_reception_money.sql; tests/migrations/reception-money-grants.test.ts).
                                     #   Client: navigation `narrowScope` (My collections, HandCoins) + Payments / Cash summary `fullScope` +
                                     #   Receivables / Provider income `income:read`; App.tsx guards + lazy billing/collections; pages/MyCollections,
                                     #   reports/CollectionsSlipReport (signature blocks), CashSummary *By receiver* links, income:read in MyIncome,
                                     #   Invoices (doctor filter), MyCard, FinanceDashboard, TodayAtAGlance, OutstandingTab, RevenueTab; help topic
                                     #   my_collections.
  # 051 (doctor's visit flow — clinic feedback 2026-10-27 G3, owner decisions 2026-10-28; MVP v1.49 §5, §8 rules 18 / 27, §9
                                     #   rules 8, 10, 16, 21, 26–27, §19, §20, §21 Encounter 5–11 — see specs/051-doctor-visit-flow/): migration
                                     #   20261029120000_doctor_visit_flow (procedures.diagnosis_id FK → diagnoses SET NULL + index;
                                     #   organizations.services_need_diagnosis default false; additive). encounter: PROCEDURE_CREATE_FIELDS +
                                     #   diagnosis_id, LINKABLE_DIAGNOSIS_KINDS ['diagnosis'], MAX_EARLIER_DIAGNOSES 50; service assertDiagnosisLink
                                     #   (kind diagnosis, same patient, live, visit not cancelled, own scope → this visit or the caller's; 400 field
                                     #   diagnosis_id errors.diagnosis_link_invalid), errors.procedure_diagnosis_required when the setting is on (an
                                     #   edit may change, not clear; status-only cancel free), errors.quantity_per_tooth (field quantity: a toothed
                                     #   non-COVERED_TEETH_KINDS procedure above 1 on create, raised or newly toothed on edit), removeDiagnosis → 409
                                     #   errors.diagnosis_linked_to_service { services }; getEncounterDetail + services_need_diagnosis,
                                     #   earlier_diagnoses (in progress, reader's scope, assistant []); repository findLinkableDiagnosis,
                                     #   findEarlierDiagnoses, findLiveProceduresLinkedTo, procedures include `diagnosis`. organization: the setting in
                                     #   ORGANIZATION_UPDATABLE_FIELDS + validator. Demo CLIs link their services. Client: useTodayActions one
                                     #   `open_visit` (start / open / read-only, never awaiting payment) + `close_visit` (Modal confirm →
                                     #   encountersApi.complete); todayGroups isDoctorBoard (provider + own Appointments Read) → WaitingTable *Open* /
                                     #   *Closed visits* / *All*, TodayBoard *Show closed visits (n)*; Encounter.tsx sections history, diagnosis,
                                     #   procedures, chart, skin, perio, plan, documents, summary (aliases complaint / findings → diagnosis; the
                                     #   Diagnosis section = intake, complaint, EncounterFindingsCard `kinds` signs, notes, `kinds` diagnoses), Services
                                     #   reminder, diagnosisLinks state (setting + earlier from the visit read); visitSteps StepId diagnosis;
                                     #   components/encounters/DiagnosisPicker (autoPickDiagnosis, reminder, inline Add diagnosis) in ProcedureDialog
                                     #   (quantity "N (one per tooth)", per-tooth saves quantity 1 + same diagnosis_id); VisitServicesCard *Tooth*
                                     #   (procedureTeethOf) + *Linked to*; PatientVisitHistory *Visits* (this visit first, count all, FileTrigger →
                                     #   DocumentUploadDialog xray per row); AdminOrg toggle; help topic record_diagnosis (was record_complaint_notes
                                     #   + record_findings). 052 builds *Send cash / insurance bill* on the Services billing slot.
  # 052 (bill hand-off — the dentist's feedback of 2026-10-27 items 1–3, owner decisions 2026-10-28; MVP v1.50 §5, §8 rules 21 /
                                     #   27, §9 rules 9 / 21 / 23 / 28, §12 rules 13 / 14 / 16 / 19 / 27 / 29 / 35 / 38–39, §19, §20, §21 Encounter 2,
                                     #   Clinic Workspace 12–15, Billing 24–31 — see specs/052-bill-handoff/): migration 20261029130000_bill_handoff
                                     #   (enum InvoiceBillAs + invoices.bill_as default coverage; invoices_encounter_live_key → unique
                                     #   invoices_encounter_draft_key (encounter_id) WHERE status = 'draft' + invoices_encounter_id_idx;
                                     #   organizations.free_follow_ups SMALLINT NULL CHECK 1–20, no default; per-organisation data step: invoices:send →
                                     #   system Owner / Admin all, Doctor own; rollback prisma/rollback/20261029130000_bill_handoff.sql, only before
                                     #   the first supplementary invoice; tests/migrations/bill-handoff-grants.test.ts). §20 pair `invoices:send`
                                     #   (core.billing). invoice.service: sendVisitBill (POST /encounters/:encounterId/bill, encounterBillRoutes,
                                     #   validateSendBill, self-audited `bill`; lockVisitInvoices FOR UPDATE then lockPatientBilling — the refresh's
                                     #   lock order; a draft made between the two answers `raced`; draft rebuilt
                                     #   with the route / new draft 201 / supplementary 201 / unchanged + billing.route_frozen / 409
                                     #   invoice.nothing_to_bill_reason.{covered_by_plan,paid_at_check_in,free_follow_up,no_fee} details {code,
                                     #   reason}; closed visit 409 invoice.visit_closed); snapshotOn(…, billAs) + snapshotColumns (cash = no insurer /
                                     #   copay / file discount); refresh / redo / completion keep bill_as; PUT /invoices/:id bill_as on a draft
                                     #   (routeSnapshot); encounterLines `except` = one or several invoices, no consultation when another live visit
                                     #   invoice exists (repo.hasOtherVisitInvoice — the supplementary invoice, rule 39); draftOnCompletion →
                                     #   completionFor → redoDraft (reason over all the visit's invoices) / draftOrReason (re-reads the visit's
                                     #   invoices under the billing lock) / supplementOnCompletion; invoiceForEncounter makes a supplementary draft for unbilled work;
                                     #   shownInvoice (draft → newest owing → newest) behind todayInvoices (+ source visit / check_in in the hook),
                                     #   todayBillingStates, completion fallbacks; visitConsultation reads the invoice holding the consultation line
                                     #   (repo.findVisitConsultationLine); waiveVisit refuses any live invoice; repo.findVisitInvoices /
                                     #   findDraftByEncounter (findLiveByEncounter removed); visitBilling (GET /encounters/:encounterId/billing,
                                     #   encounterBillingRoutes — rows → invoice by line or plan chain, can_bill_insurance, unbilled_count,
                                     #   bill_out_of_date, collected_by per person net of refunds via repo.findInvoicePayments, null without Payments
                                     #   Read); presentDetail payments received_by_user. Cancel guard: shared/clinical-hooks beforeEncounterCancel /
                                     #   runBeforeEncounterCancel (inside encounter.service cancelEncounter's updateAlongside transaction) →
                                     #   invoice.hooks assertVisitCancellable (409 encounter.has_issued_invoice { invoice_id, invoice_number }).
                                     #   billing.repository stale_draft also lists in-progress visits (+ encounter_status, draft first). Free follow-ups:
                                     #   shared/visit-category freeFollowUps + VisitHistoryEntry.has_procedures (encounter.repository findVisitHistory
                                     #   counts completed procedures → VisitHistoryRow); callers categoryOfNewVisit / visitCategoryOf (+ free_follow_ups
                                     #   in the answer) / loadBoardCategories; organization constants FREE_FOLLOW_UPS + NEW_CLINIC_FREE_FOLLOW_UPS = 1
                                     #   (createOrganization, platform-tenant provisionTenant, scripts/seed.ts); onboarding recommended item
                                     #   free_follow_ups (/admin/org, done once chosen). Client: api/invoices sendBill / visitBilling / BillAs /
                                     #   VisitBilling, InvoicePayment.received_by_user, Invoice.bill_as; Encounter.tsx Services slot (Send insurance /
                                     #   cash bill or Send bill, chips encounter.bill.chip_*, Open invoice, Send again, out-of-date Alert);
                                     #   components/encounters/CollectedByCell (VisitServicesCard `collection` prop, *Collected by* column);
                                     #   Invoice.tsx *Bill as* SegmentedControl + billed-as-cash line + *Received by*; BillingTab *Received by*;
                                     #   useTodayActions sentBill (*Bill sent — …*, Open invoice, Take payment on an In-progress card); AdminOrg *Free
                                     #   follow-ups in the window*; help topic complete_visit.
  # 053 (prescriptions, phase 1a — clinic feedback and owner decisions 2026-10-28; MVP v1.51 §28 RX1–RX13, RX15, RX20, RX22,
                                     #   §3 S1, §5, §6, §7 r8, §9 r16 / r21, §16 r15, §19, §20, §21 Prescriptions — see specs/053-prescriptions/;
                                     #   phase 1b = T025–T041, rules marked *(1b)*): migrations 20261029140000_prescriptions_enum (TextSuggestionContext
                                     #   += prescription_instructions / prescription_notes) + 20261029150000_prescriptions (9 enums, organizations.
                                     #   prescription_paper_size a5 / a4, tables drug_catalog_items / prescriptions / prescription_items /
                                     #   prescription_diagnoses — forced RLS, tenant-tables DELETE, state CHECKs (draft = no number / code / issued_at);
                                     #   data steps: pairs, per-organisation grants (Owner / Admin all four, Doctor read + write own + print, Assistant
                                     #   read + print), plans += core.prescriptions, feature_flags row; tests/migrations/prescriptions-grants.test.ts).
                                     #   Module core.prescriptions (records) = prescriptions read / write / print + drug_catalog write. shared/dose.ts
                                     #   (quantityFor, courseEnd, dailyMg) + shared/prescription-safety.ts (published table: allergy groups + cross,
                                     #   condition / medication terms, INTERACTIONS, CONDITION_RULES; evaluate → { key, severity, item, rule, params },
                                     #   highKeys / unacknowledged) — client mirrors components/prescriptions/{dose,safety}.ts, fixtures
                                     #   tests/fixtures/{dose,prescription-safety}-reference.json (+ client copy). shared/specialty-seeders.ts takes
                                     #   several seeders per slug (deduped per run). modules/drug-catalog (GET /drug-catalog: prescriptions:write or
                                     #   drug_catalog:write — most used 180 days on focus, `all=true&status=` the admin list; POST / PUT / activate /
                                     #   deactivate drug_catalog:write; seeded identity → 422 drug_catalog.identity_locked; drug-catalog.seed.ts 30
                                     #   `dental:<slug>` entries, one seeder per DENTAL_SPECIALTY_SLUGS). modules/prescription (encounterPrescriptionRoutes
                                     #   /encounters/:encounterId/prescriptions — list { prescriptions, window_open, issuer, letterhead } + create;
                                     #   patientPrescriptionRoutes; prescriptionRoutes /prescriptions GET / PUT (expected_updated_at) / DELETE draft /
                                     #   issue (CAS + nextSequenceTx + Crockford code + snapshots; 409 warnings_unacknowledged { warnings, missing };
                                     #   403 license_required) / cancel / correct; prescription.hooks onEncounterCancelled discards drafts;
                                     #   prescription.timeline type `prescription`); intake latestWeightForPatient; support-session deny rows; audit
                                     #   registry prescriptions (sensitiveRead, nested under encounters) + drug-catalog; report kind `prescription`.
                                     #   Client: api/{prescriptions,drug-catalog}.ts; components/prescriptions/ (PrescriptionPanel lazy in Encounter.tsx
                                     #   panel `prescription` after `diagnosis`, PrescriptionEditor, ItemRow, DrugCombobox, DiagnosisChips,
                                     #   SafetyWarnings, IssuedCard, CancelDialog, labels / lines / print); reports/PrescriptionReport.tsx + reports/qr.ts;
                                     #   ReportDocument `size` (A4 / A5) + `watermark`; ReportMenu `category`; FindingRow *Prescribe*; NextStepsPanel
                                     #   *Print prescription*; VisitSummaryCard row; VisitReport section; pages/AdminDrugs (/admin/drugs); licence +
                                     #   specialty in UserDetailsDialog, clinic licence + paper size in AdminOrg; help topics prescriptions / manage_drugs.
                                     #   PHASE 1b (prescribing speed — §28 RX14, RX16–RX21 built as written, a 1.51 addition; T025–T041): migrations
                                     #   20261029160000_prescriptions_speed_enum (MessageTemplateType / MessageRelatedType += prescription) +
                                     #   20261029170000_prescriptions_speed (enums AllergyStatus / PregnancyStatus; patients.allergy_status default
                                     #   unknown + pregnancy_status / _on / pregnancy_due_on + CHECK; prescriptions.allergy_status_snapshot; table
                                     #   prescription_sets — owner_user_id null = clinic-wide, items JSON 1–10, CHECKs, forced RLS; data step per
                                     #   organisation: backfill `listed`, system Receptionist prescriptions:print — tests/migrations/prescriptions-speed).
                                     #   shared/dose.ts + isChild (<12) / weightFresh (≤30 days) / defaultMgPerKg / doseFromWeight (mL to 0.5, capped at
                                     #   paed_max_single_mg); prescription-safety.ts + allergy_unknown (replaces no_allergies), pregnancy flag +
                                     #   pregnancy_confirm (> 294 days), weight_missing / weight_stale, paed_dose_range / paed_daily_max / paed_single_max;
                                     #   message-placeholders.ts + type prescription, prescription_number / prescription_lines / verify_code,
                                     #   formatPrescriptionLines (one line, " ؛ ") — all mirrored, fixtures extended. modules/prescription-set (five
                                     #   files + constants + prescription-set.seed.ts — six `dental:<slug>` sets on the dental specialty seeders;
                                     #   GET /prescription-sets?encounter_id= (matching codes first, then personal, then clinic) / GET /manage
                                     #   (drug_catalog:write) / POST (scope personal | clinic) / PUT / DELETE soft; personal ≤ 50, another's 404;
                                     #   itemsForDraft skips inactive / controlled / missing). modules/prescription: POST draft `set_id` | `repeat_of`
                                     #   (one source; `skipped`; childDoseOf re-doses a child's set / repeat lines), visit list + `dosing` + `on_course`,
                                     #   item `limits` + `mg_per_kg`, GET /:id read OR print (print-only = issued + today's visit + worksIn, else 404),
                                     #   POST /:id/send + /send/preview (prescriptions:print + messages:send → messageService with the default
                                     #   `prescription` template; 409 no_template), prescription.summary.ts (summary key `prescriptions` { recent,
                                     #   on_course, open_visit }), prescription.today.ts (Today field `prescriptions_ready`). message module: related
                                     #   type prescription (findPatientPrescription; doctor_name = prescriber), manual routes refuse it
                                     #   (MANUAL_RELATED_TYPES); message-template.seed.ts six prescription templates. patient: allergy_status +
                                     #   pregnancy fields (patient.rules resolveAllergyStatus / checkPregnancy; 422 conflicts), patient import → listed.
                                     #   Client: api/prescription-sets.ts; components/prescriptions/{SetChips,SaveSetDialog,ChildDoseHint,SendDialog,
                                     #   RecentPrescriptionsCard,OnCourseChip}; pages/AdminPrescriptionSets (/admin/prescription-sets); Today chip
                                     #   *Prescription ready* (useTodayActions — TodayCard / WaitingTable, AppointmentDialog); PatientForm *No known
                                     #   allergies* + pregnancy flag; hub header chips, OverviewTab card, PatientStrip `onCourse`; NextStepsPanel *Send to
                                     #   patient*; help topic prescription_sets. Tests: server tests/prescription-sets/{sets,apply},
                                     #   tests/prescriptions/{child-dosing,repeat-summary,front-desk}, tests/patients/{allergy-pregnancy,allergy-rules}.
  # 054 (follow-up policy — the tester's scenario and the owner's decisions of 2026-10-30; MVP v1.54 §5, §8, §9 rule 23, §19 — see
                                     #   specs/054-follow-up-policy/): migration 20261030200000_follow_up_policy (appointments.visit_category +
                                     #   tables follow_up_entitlements (window, allowed count, fee snapshot, dates, closed state; forced RLS, tenant-tables KEEP) and follow_up_redemptions (slot, unique per appointment and per entitlement slot) written by the arrival decision's `record` in the same transaction, organizations.follow_up_policy_confirmed_at, backfill from
                                     #   the live visit, rollback prisma/rollback/20261030200000_follow_up_policy.sql). shared/visit-category.ts
                                     #   arrivalCategoryFor (the rule over ARRIVALS: anchor = latest new-consultation arrival, its own snapshotted window /
                                     #   allowance, closed case, treatment sessions never count; result carries `basis`); visitCategoryFor kept for the
                                     #   fixture. shared/arrival-category.ts = the seam (registerArrivalCategory / decideArrival) the appointment module
                                     #   calls without importing encounters; modules/encounter/encounter.arrival.ts registers it (advisory lock on
                                     #   organisation:patient:provider, history, decision, stamp), encounter.arrival.repository.ts (findArrivalHistory — an
                                     #   arrived appointment with no stamp reads as its live visit's category; visits without an appointment too).
                                     #   appointment.service transition: first arrival (or an early one that moves to today) decides in ONE transaction with
                                     #   the status write (repo.inTransaction / updateFromStatusWithin); the check-in gate takes `category`;
                                     #   createWalkInForEncounter stamps its own appointment; createEncounter copies the stamp (FixedCategory), else the
                                     #   arrival rule at creation. encounter.visit-category.ts: answer + Today card fields visit_category /
                                     #   follow_ups_since_consultation / follow_up_basis. organization.service stamps follow_up_policy_confirmed_at on the
                                     #   first window / allowance save; onboarding item follow_up_policy (path /admin/billing#follow-up-policy). Client:
                                     #   components/billing/FollowUpPolicyCard (on AdminBillingSettings; the inputs left AdminOrg), components/appointments/
                                     #   FollowUpBasisNote (alert + Today chip, LiveFollowUpNote in AppointmentDialog), help topic follow_up_policy.
  # 055 (dev clock, MVP v1.55 — see specs/055-dev-clock/): development only; DEV_TIME_TRAVEL=true with NODE_ENV=development mounts GET/PUT/DELETE /api/v1/dev/clock (loopback +
                                     #   same-site, Redis `dev:clock:offset_ms`, no migration); shared/dev-clock.ts swaps globalThis.Date for a Proxy; dev builds of the client apply the same shift; header *Dev clock*.
  # 056 (treatment sessions — the owner's analysis and decisions of 2026-10-30 #4 / #7 / #10 / #11; MVP v1.56 §8, §9, §11 rules 17–19, §12, §19 — see
                                     #   specs/056-treatment-sessions/; stacked on 054): migrations 20261031100000_treatment_sessions_enum (VisitCategory +=
                                     #   treatment_session, NoChargeReason += treatment_session) + 20261031100100_treatment_sessions (treatment_plans.expected_session_count
                                     #   CHECK 1–50 + session_count_reason / _changed_at / _changed_by, appointments.treatment_plan_id and encounters.treatment_plan_id FKs
                                     #   SET NULL + indexes, data step: a visit whose live procedures belong to ONE plan is linked; rollback prisma/rollback/
                                     #   20261031100100_treatment_sessions.sql). shared/session-plan.ts = the seam (registerSessionPlanLookup / assertSessionPlan: same
                                     #   patient, plan accepted / in_progress, organisation-level, any doctor) so the appointment and encounter modules never import
                                     #   treatment plans; modules/treatment-plan/treatment-plan.sessions.ts (+ .sessions.repository.ts: setExpectedSessions with a reason
                                     #   when raising on an open plan, buildSessions / sessionTotal / sessionsOfPlan = the COMPUTED list, sessionLabels, the `plan_session`
                                     #   Today card field, linkVisitToPlan) — PUT /treatment-plans/:id/sessions, GET /treatment-plans/:id adds sessions; appointment:
                                     #   treatment_plan_id on create / update (before arrival) / walk-in; encounter: copied at creation, PUT /encounters/:id/treatment-plan,
                                     #   first plan procedure links the visit (reconcileProcedureLink); encounter.arrival.ts: an appointment linked to an open plan arrives as
                                     #   `treatment_session` (fee 0 in consultationFee, system reason `treatment_session`, Today stat `treatment_sessions`); the pure rule
                                     #   ignores sessions for anchor and allowance but keeps their case_closed. Client: components/treatment-plans/{SessionsCard (+ expected
                                     #   dialog), VisitSessionControl}, plan picker in BookAppointmentDialog and WalkInCheckInDialog, Appointments page carries `treatmentPlan`
                                     #   in the navigation state (*Book session*), Today chip `session`, locales treatmentSessions.*, help topic treatment_sessions.
  # 057 (pricing agreement — the owner's analysis and decisions of 2026-10-30 #3 / #11 / #12; MVP v1.57 §11 rules 20–22, §12 rule 41, §19 — see
                                     #   specs/057-pricing-agreement/; stacked on 056): migrations 20261031200000_pricing_agreement_enum (LineKind += plan_agreement) +
                                     #   20261031200100_pricing_agreement (enums PlanPricingMode / PlanBillingSchedule, treatment_plans.pricing_mode default per_session, table
                                     #   plan_agreements — forced RLS, tenant-tables KEEP, checks: fixed ⇔ schedule, by_phase ⇔ phase_amounts, total ≥ 0 — and
                                     #   invoice_items.plan_agreement_id / treatment_phase_id; NO data step: every plan stays per session; rollback only before the first
                                     #   plan_agreement line). modules/treatment-plan/treatment-plan.agreement.ts (+ .repository.ts): buildAgreement validates the accept step's
                                     #   pricing choice (total at the clinic's digits, schedule, phase amounts adding up, defaults in proportion) and acceptPlan records version 1
                                     #   inside its own lock; agreementOf = the live agreement in GET /treatment-plans/:id. invoice.service invoiceForFixedPlan (via invoiceForPlan):
                                     #   scope follows the schedule (400 plan.scope_not_allowed), one plan_agreement line for target − billed under repo.lockPlanRow taken inside
                                     #   the patient-locked build(tx), cash snapshot, 409 plan.agreement_exceeded; agreementBilled / repo.sumAgreementBilled = live lines minus the
                                     #   net of credit notes; encounterLines treats planned items of a fixed plan as billed elsewhere (repo.findFixedPlanItemIds);
                                     #   planInvoices adds `agreement` figures (net). Client: AcceptPlanDialog `pricing` control (per session / fixed, full / by phase with a running
                                     #   sum), components/treatment-plans/AgreementCard, PlanInvoiceDialog follows the schedule, locales planAgreement.*, help topic plan_agreement.
  # 058 (additional cost approval — the owner's decisions of 2026-10-30 #4 / #5 / #8 / #9; MVP v1.58 §11 rules 23–26, §12 rule 33, §19, §20 — see
                                     #   specs/058-additional-cost-approval/; stacked on 057): migration 20261102100000_additional_cost_approval (enums, table
                                     #   additional_cost_requests — forced RLS, tenant-tables KEEP, checks: amount > 0, reason 3–1000, consent record whole or absent and a guardian
                                     #   named, decision ⇔ decided_at — procedures / planned_procedures.additional_cost_request_id, pairs + per-organisation grants; rollback only
                                     #   before the first request). §20 resource `additional_costs` (module core.plans): request (Owner, Admin, Doctor own), record_consent (Owner,
                                     #   Receptionist, Doctor own), approve (Owner, Accountant — role.service refuses it on the system Doctor and Receptionist), read (all).
                                     #   modules/additional-cost: service (requestCost on an accepted / in-progress plan 409 additional_cost.plan_not_open; recordConsent names the
                                     #   recorder and the consenter apart, agreed → pending_financial_approval with expires_at = +30 days, declined → rejected; decide only after the
                                     #   consent, compare-and-set 409 additional_cost.stale_state, effect in the same transaction under the plan row lock; withdraw = the requester
                                     #   or an Owner; expire = the daily step), effect (per session: planned item in the last open phase or a new phase *Additional*; fixed plan:
                                     #   agreement version n+1, by-phase adds to the last phase; an emergency procedure becomes the work of a completed planned item at the approved
                                     #   amount), link (assertLinkable — the encounter module's check: pending, same patient, one procedure, quantity 1), expiry (lifecycle step
                                     #   `additional-costs`, directory read in platform-lifecycle.hosts.repository), every transition self-audited with the actor, bell notices
                                     #   (type alert, keys notification.additional_cost_*). invoice.repository BILLABLE_PROCEDURE leaves a procedure of an unapproved request out
                                     #   of the visit's lines and counts. Client: api/additional-costs, components/treatment-plans/{AdditionalCostsCard, AdditionalCostItem,
                                     #   AdditionalCostDialogs} on the plan page, pages/AdditionalCostApprovals (/billing/approvals, additional_costs:approve), ProcedureDialog
                                     #   *Additional cost* picker, VisitServicesCard *Pending approval* badge, locales additionalCosts.*, help topic additional_costs.
  # 059 (a doctor reopens their own visit, MVP v1.59 §9 rules 9 / 25 — see specs/059-doctor-reopen-visits/): Encounters Update at own scope reopens the doctor's own completed visit at
                                     #   any time, from the visit page and the *Closed visits* rows; another doctor's visit answers 404; the supplementary invoice is unchanged.
  # 060 (desk bill alerts, MVP v1.60 §12 rule 40, §13 rule 23 (d), §6 rule 9 — see specs/060-desk-bill-alerts/): home card, pop-up with a chime (`bill_alert_sound`), bell and an Invoices badge
                                     #   on a doctor's sent bill, a visit closed with an amount due and the arrival of a patient who owes from before; GET /billing/to-collect; shared/billing-events.ts seam;
                                     #   client components/billing/{BillAlerts,BillsToCollectPanel}, components/dashboard/BillsToCollect.
  # 061 (VAT check at issue, MVP v1.61 §12 rule 42 — see specs/061-vat-check-at-issue/): Issue reads the VAT terms again (rate, citizen exemption, service lines) and refuses a stale draft
                                     #   (409 invoice.vat_changed) until Refresh; a service line's tax follows its service; the issue audit entry carries the terms.
  # 062 (export quality, IN PROGRESS on branch 062-export-quality, spec note v1.63.16 — read Amendment A at the end of specs/062-export-quality/spec.md first): on master so far, tranche 1
                                     #   and FR-070: client reports/pdf.ts renderPdfBlob is the only PDF build path, builds run one at a time and reports/fonts.ts resetReportFonts runs before each, because react-pdf's
                                     #   parsed font leaks its glyph map between documents (a printed Arabic page could lose a letter).
  # 063 (clinic e-invoicing - ZATCA Phase 1 + 2 for the clinic's own invoices and credit notes; MVP v1.63 §12 rule 43; Lane 3 - see
                                     #   specs/063-clinic-einvoicing/, runbook docs/operations/einvoicing.md): tables einvoice_settings / einvoice_units (sealed key,
                                     #   CSR, certificates, chain position last_icv + last_hash) / einvoice_documents (immutable content, status pending / reported /
                                     #   cleared / rejected, retry bookkeeping) / einvoice_attempts under forced RLS (migration 20261104100000_clinic_einvoicing; enums
                                     #   EInvoice*, InsurerShareMode, InvoiceEInvoiceMode; invoices / credit_notes.einvoice_mode none | phase1 | phase2); permissions
                                     #   `einvoicing:read` (Owner, Admin, Accountant) / `einvoicing:manage` (Owner only - also an OWNER_ONLY_PAIR) in module core.billing.
                                     #   shared/einvoicing/ (REUSED, not forked): ubl.ts (UBL 2.1 builder, kinds invoice / credit_note / debit_note for the checks only),
                                     #   xades.ts (hash transform, XAdES-BES signature with native crypto, 9-tag QR), csr.ts (secp256k1 key + CSR), provider.ts
                                     #   (ZatcaGateway port), sandbox.ts (sandboxZatcaGateway - OTP 123456, failure modes), zatca-gateway.ts (the real HTTPS client,
                                     #   paths/headers confirmed on the first simulation walk). shared/einvoice-hooks.ts = THE seam: invoice.service issueInvoice and
                                     #   invoice.credit createCreditNote call runBeforeIssue (certificate gate, line/buyer/amount checks - before anything is written)
                                     #   and runOnIssued (LAST block of their transaction: the document(s) + the unit's chain row FOR UPDATE; lock order invoice ->
                                     #   patient billing -> unit); runDocumentsOf feeds the invoice answer's `einvoice` block; billing never imports the module.
                                     #   modules/clinic-einvoice/: gate.ts (CertificateGate - Q4: block + Owner emergency switch), strategy.ts (InsurerShareStrategy -
                                     #   `patient_only` built, `split` = 501 until Q1), documents.ts (orchestrator), onboarding.ts (start / compliance CSID / checks /
                                     #   production CSID / renew / revoke; gatewayFor), report.ts (runReportTick: due documents in ICV order, backoff 5 min / 15 min /
                                     #   1 h / hourly, 20 h and 24 h notices, certificate 30 / 7 day notices), notices.ts, queue.ts (`einvoice:tick` every 5 min,
                                     #   registered queue `einvoice`), hooks.ts (registers the seam and the `einvoice_blockers` Today card field), service / controller /
                                     #   validator / routes at /api/v1/einvoicing; src/cli/einvoice-tick.ts; scripts/einvoice-build-timing.ts (~3 ms under the lock).
                                     #   Invoice side: `einvoice_status` on rows + filter, `einvoice` block on the detail (Invoices Read all), POST /invoices/:id/
                                     #   credit-and-reissue (Invoices Update + Create). Tenant export carries the signed XML (einvoice/ folder). Client: api/einvoicing.ts,
                                     #   pages/AdminEInvoicing (/admin/einvoicing), components/einvoicing/{TaxDetailsForm,OnboardingSteps,CertificateNotice,
                                     #   DocumentsTable,EInvoiceChip,EInvoiceBanner}, reports/EInvoiceQr (QR + bilingual title on InvoiceReport / CreditNoteReport).
                                     #   Owner items: Q1 insurer share, Q4 certificate rule, the real simulation walk, counsel L-4 - docs/todo-later.md.
  # 064 (compact diagnosis + the consultation record, MVP v1.63.10 §9 rules 16 / 31 - see specs/064-compact-diagnosis/): client - components/encounters/{VisitContextCards,
                                     #   useVisitContext (photo + coverage reads, idle / loading / error / ready, stale answers dropped), InsurancePolicyModal (read-only), visitRecord (the missing-parts
                                     #   mirror)}, PatientStrip `contextOnly`, intake `compact`, the Diagnosis panel as three columns with the notes row below. Server - organizations.services_need_record
                                     #   (migration 20261106200000, off by default, Owner via Organization Write): encounter.service missingForServices (complaint, signs_symptoms, diagnosis) used by
                                     #   POST /encounters/:id/procedures (400, one field failure per missing part, before the rule-26 link check) and GET /encounters/:id (`services_need_record`,
                                     #   `missing_for_services`); the seeded catalogue sign `local:none-found` "No signs or symptoms"; the Services section disables Add procedure and lists the missing
                                     #   parts, AdminOrg has the toggle.
  # The tester's notes of 2026-11-05 (no feature folders; see 16-status-2026-10-31.md): paid services locked (v1.63.8, §12 rule 44): a service on an issued invoice answers 409
                                     #   procedure.billed_locked; a return request approved by an Invoices Update holder issues the credit note in one transaction. Statement (v1.63.11): GET /patients/:id/statement,
                                     #   tables per doctor. Payment receipt (v1.63.12): GET /payments/:id/ticket, an 80 mm bilingual PDF, not a tax invoice; the visit ticket
                                     #   (v1.81) is built in the client from the arrival (reports/TicketReport VisitTicketReport, components/billing/ticketPdf
                                     #   buildVisitTicketBlob) and needs no invoice or payment. Cash count (v1.63.13): modules/cash-count, pages/CashCounts,
                                     #   components/billing/CashCount*; custody lock shared with payments and refunds; the first count is a baseline. Visit documents (v1.63.14, §29): modules/visit-document,
                                     #   components/visit-documents/; a medical report, a review notice and a doctor's report; the sick leave is not built. Visit summaries (v1.63.15): GET /encounters?summary=true.
  shared/perio-research.ts           # 021 US15: surface areas, ICC(2,1), Bland-Altman, Pearson r + t-CDF p-value, chi-square + incomplete gamma (Lanczos ln Γ)
  shared/intake.ts                   # 020: SPEC §9 VisitIntake rules as data and pure functions — INTAKE_FIELDS (range, decimals, unit), isValidIntakeValue, bmi,
                                     # isEmptyIntake; mirrored in client/src/components/intake/intake.ts, both tested against tests/fixtures/intake-reference.json
  shared/perio.ts                    # 019: SPEC §10 periodontal rules as pure functions — furcationEntrances, attachmentLevel, summarize (P6), compareExams (P9),
                                     # PROBING_ORDER (192 steps); mirrored line by line in client/src/components/perio/metrics.ts, both tested against tests/fixtures/perio-reference.json
  shared/arabic.ts                   # 017: foldSearchText (alef forms, ta marbuta, diacritics, digits) — the catalogue's search_text; mirrored in client/src/utils/arabic.ts
  shared/{errors,guards,validation,queue,mailer,time,cache,sequence}.ts   # AppError factories, denyAll, validator chains, BullMQ, mailer, HH:mm/date helpers,
                                     # Redis read-through cache, nextSequence (per-org counters — patient/encounter numbering)
  shared/teeth.ts                    # tooth numbering/anatomy: Universal 1-32 permanent, FDI 51-85 deciduous, surfacesFor, dedupeSurfaces
  shared/{planned-work,money}.ts     # PlannedToothItem shape for the odontogram planned layer; money() / roundMoney() 2-decimal formatting (011)
  shared/clinical-hooks.ts           # plugin seam (v2, 011) between the 009 clinical engine and feature modules — beforeProcedureSave/onProcedureSaved/
                                     # onEncounterCancelled/registerPlannedWorkSource; dental and treatment-plan both register here, no reverse import
  shared/{file-signature,storage}.ts # 012: detectFileType (JPEG/PNG/PDF/TIFF/DICOM by magic bytes, no dependency), FileStorage port +
                                     # LocalFileStorage (documentKey, atomic .part+rename writes); 026: S3FileStorage (STORAGE_DRIVER=s3, same interface,
                                     # ready() for /health/ready, downloads still stream through fileResponse — no pre-signed/public URLs)
  shared/phone.ts                    # 013: canonicalPhone(raw, country) → E.164 with the branch country's dialling code (SA/AE/KW/QA/BH/OM/EG/JO),
                                     # phoneSearchNeedle (≥ 6 digits); the SQL twin canonical_phone() lives in the phone_normalized migration (parity-tested)
  shared/log/                        # 029: events.ts (LOG_EVENTS catalogue + logEvent — the one place a business/security event is named),
                                     # error-fields.ts (errorFields(err): class/code/scrubbed first line/stack frames, never echoed data), route.ts (routeOf —
                                     # low-cardinality route pattern from req.params, survives Express's baseUrl reset on error propagation), outbound.ts
                                     # (timedCall(target, operation, fn) wraps every outside call — WhatsApp/SMS/SMTP/Meta Graph/S3/error-tracking),
                                     # jobs.ts (instrumentWorker(worker, queue) on all eight BullMQ workers + withJobContext(processor), withOrigin(data)
                                     # for queue.add call sites), heartbeat.ts (app.heartbeat every 60s — the obs-logs-stopped alert watches this, not traffic),
                                     # process.ts (onUncaughtException/onUnhandledRejection — flush-then-exit with a 2s cap)
  shared/redact.ts                   # 026 (keys) + 029 (value patterns: email/phone/national_id/card via Luhn/jwt/URL token params; extended key list —
                                     # message content, codes, card data, names); config/logger.ts defaultMeta (service/env/version) + 8KB size cap
  utils/response.ts                  # successResponse / createdResponse / errorResponse / fileResponse (the only res.* — envelope + file streaming, 012);
                                     # 029: errorResponse logs `access.denied` once per 403 from a known refusal key
server/prisma/schema.prisma          # 125 models (snake_case plural via @@map) + 180 enums as of 064 (105 + 142 at 038, 54 + 81 at 025) (023 added the communication + message_send_params migrations; 024 the segmentation migration; 025 reporting_indexes); migrations/ (0_init, typed_enums, rbac_permissions, audit_logs,
                                     # branch_settings, appointments, patient_numbering, encounters, dental_chart, tooth_condition_types,
                                     # dental_procedure_kinds, treatment_plans, documents, patient_phone_normalized, user_preferences, workflow_power_tools — 015: holiday ranges/copy, waitlist link, clinical_findings — 017: catalogue table, finding kinds + permission data step, perio_charting — 019: exam/tooth/site tables + perio_chart permission data step, visit_intake — 020: visit_intakes + GlucoseTiming, three hand-written CHECKs, the encounters follow-up index, encounters:record_intake / follow_ups:read permission data step, etc.)
server/scripts/{seed.ts,copy-locales.cjs}
client/scripts/extract-side-teeth.mjs # 016: one-off generator of anatomical/toothSideShapes.ts (not shipped; `--src <dir>` for local SVGs)
server/tests/                        # Jest: architecture/, middleware/, modules/, rbac/ (§20 matrix replay, permission arrays + per-role document
                                     # ownership fixtures since 012), audit/ + auth/ + appointments/ + encounters/ + dental/ + treatment-plans/
                                     # (plans, lifecycle, state-machine, items, chart, link, timeline, amend, bulk — need Redis, REDIS_DB=1) +
                                     # documents/ (signature, storage, upload, read, privacy, update, archive, encounter-link, timeline, audit —
                                     # UPLOAD_DIR points at an OS temp dir, emptied by global-setup), patients/ (phone matching + TS/SQL parity, 013),
                                     # intake/ (rules vs the fixture, appointment-intake, encounter-intake, audit) + follow-ups/ (list, sources) +
                                     # migrations/ (permission data steps replayed: clinical-findings, perio, visit-intake) — 020,
                                     # locales/, config/, setup/

client/src/
  main.tsx, App.tsx, i18n.ts         # ErrorBoundary → ToastProvider → data router (createBrowserRouter since 013, for useBlocker; RouteCrashScreen
                                     # errorElement); i18n skips the HTTP backend under Vitest
  utils/date.ts                      # 013: localToday() / addDays() — the clinic's calendar day, never toISOString()'s UTC day; addMonths (014)
  utils/arabic.ts                    # 017: foldSearchText mirror (marks a catalogue result already on the visit)
  utils/series.ts                    # 014: nextInSeries (Chair 9 → Chair 10, R-09 → R-10) for *Save and add another*; slugify (role slugs)
  preferences/store.ts               # 014 (MVP v1.6): per-user preferences — hydrate from login/restore, usePreference (useSyncExternalStore),
                                     # setPreference (coalesced PATCH, failures keep the value), one-time migration of the old per-browser keys
  styles/{tokens,fonts,base,effects}.css   # DESIGN TOKENS (@theme), self-hosted Cairo, base styles, effect utilities
  api/client.ts                      # THE axios instance: VITE_API_URL, Accept-Language/Authorization, envelope → ApiError, single-flight refresh on 401
  api/{auth,patients,users,organizations,branches,roles,permissions,audit-logs,appointments,waitlist,providers,encounters,services,dental,treatment-plans,documents,clinical-catalog,perio,intake,follow-ups,exchange,microbiology,research,segments,campaigns,reports}.ts   # endpoint helpers — pages never import axios;
                                     # intake.ts / follow-ups.ts (020) also export the objects `intakeApi` / `followUpsApi`;
                                     # documents.ts: FormData upload with progress, fetchFile (blob, for preview/download);
                                     # exchange.ts / microbiology.ts / research.ts (021 US14/US15)
  components/exchange/               # 021 US14: ExportMenu (permission-gated, anonymise toggle locked on for non-Owner/Admin, xlsx format
                                     #   lazy-builds via buildXlsx), QrExportModal (lazy `qrcode-generator`), ImportMenu (FileTrigger — one click
                                     #   opens the file picker, no intermediate dialog), ImportPreviewDialog (per-item selection, mismatch
                                     #   confirmation), buildXlsx (lazy `write-excel-file`) — mounted on the hub's Chart tab and the perio exam page
  components/ui/                     # the design system (barrel index.ts): Button, Input, Select, Textarea, Toggle, FormField,
                                     # Checkbox, Alert, Badge, IconWrapper, Card, StatCard/StatsGrid, PageHeader, Table family, FilterBar,
                                     # Modal (<dialog>), Pagination, Avatar, Timeline, DetailCard, Toast, EmptyState, Skeleton, FilePicker
                                     #   (012: hidden <input type=file> + Button + drop zone — the only such input outside this folder);
                                     # topLayer.ts (013: open modals register here and toasts portal into the top one — visible above ::backdrop);
                                     # SegmentedControl (single choice, radiogroup, RTL-aware arrows), Chip (toggle/action), FileTrigger (button that
                                     #   opens the file picker directly — the second kit file input) — 014;
                                     # Toast takes an optional action button (015, e.g. *Undo*);
                                     # Combobox (017: async search-as-you-type listbox, footer option, most-used on focus);
                                     # StepBar (018: numbered steps with completion ticks, aria-current="step", scrolls sideways when narrow; kept in the kit and the gallery, the visit page no longer mounts it)
  components/patients/QuickPatientDialog.tsx   # 015: register a patient inside the booking dialog (returns the new patient)
  components/appointments/RescheduleConfirmDialog.tsx   # 015: confirm a drag-to-reschedule (cancel + linked create)
  components/documents/useArchiveWithUndo.ts   # 015: archive with a 10 s Undo toast
  # 015 server routes: POST /branches/:id/working-hours/copy, POST /branches/:id/holidays/copy (+ range create), GET /appointments/next-available,
  #   POST /dental-charts/:id/teeth/status/bulk, POST /auth/reset-password now returns a session; shared/cache.ts invalidateAvailability(branchId)
  components/RequirePermission.tsx   # route guard → /dashboard when the grant is missing
  components/ErrorBoundary.tsx       # translated CrashScreen / RouteCrashScreen (router errorElement) / class ErrorBoundary (013)
  components/UnsavedChangesPrompt.tsx  # 013: Stay / Leave modal driven by useBlocker + beforeunload (visit notes, role edits)
  components/patients/               # 013: PatientPicker (search-as-you-type, used by booking, waitlist, plans filter), PatientForm (register + edit,
                                     # secondarySubmit for *Register and book*), form-values.ts (patient ↔ form values); ProfileSectionBar (014)
  components/appointments/           # CalendarGrid, BookAppointmentDialog, AppointmentDialog (+ Start visit, transitions gated by api/appointments
                                     # canTransition), ProviderScheduleDialog (014: branch hours, *Copy to other open days*), AppointmentList (013 list
                                     # view), WaitlistEntryDialog (014, extracted from the Waitlist page; *Add to waitlist* from booking)
  components/encounters/             # 018 (MVP v1.11): visitSteps.ts (pure completion marks: saved values only, never blocking), summaryWarnings.ts (soft warnings, open visit only),
                                     #   VisitSummaryCard (recap + warnings + follow-up + *Complete visit*), FollowUpCard (moved into *Summary*); the page now opens one section at a time through `VisitPanelBar` and `?panel=` (the others are hidden),
                                     #   the chart is inline (no modal), `chartVersion` → DentalChartSection `refreshKey`;
                                     # FindingDialog (017; was DiagnosisDialog), findings/ (EncounterFindingsCard — catalogue search + groups, FindingRow — one-click role/certainty/teeth,
                                     #   addToChart.ts — mapped finding → dental chart via the bulk endpoints), ProcedureDialog (service picker pre-fills name/price, live total; material/shade + Resolves conditions when a tooth is set;
                                     # 013: ToothNumberInput, Cancel procedure), startVisit.ts (start or resume the visit of an appointment, 013)
  components/dental/                 # teeth.ts (mirrors shared/teeth.ts; toothLabel Universal/FDI/Palmer), geometry.ts (zones, region filters), summary.ts, toothShapes.ts (react-odontogram crowns, MIT — generated),
                                     # work.ts (existing + planned work by procedure kind: workOf, bridgeConnectors, plannedWorkOf, plannedBridgeConnectors),
                                     # Odontogram (occlusal arch, per-surface overlays, existing/planned work layers (Existing/Planned/Both view) + bridge
                                     #   connectors, Ctrl/Cmd multi-select), ToothPanel (+ Planned work card), ConditionDialog (single/edit/bulk),
                                     # SelectionCard (+ Plan procedure action, 011), DentalSummary,
                                     # ChartSettingsDialog, DentalChartSection (patient-profile section + encounter modal; label mode + work-view in
                                     #   localStorage, region quick-select, allowPlan prop for the profile's Plan procedure dialog;
                                     #   018: refreshKey (reload teeth in place, selection kept), onTeethChange, onPlanChange; PlanTeethDialog encounterId links a new plan to the visit),
                                     # ToothNumberInput (013: tooth typed in the chart's notation, live tooth-name hint; parseToothLabel in teeth.ts)
                                     # 016 (MVP v1.9): chartView.ts (ChartStyle/ChartViewProps/ChartSelectExtra — the contract both renderers implement),
                                     #   ToothChart.tsx (style switch by the `chart_style` preference, React.lazy Advanced), ChartLegend.tsx, chartText.ts,
                                     #   useToothActivation.ts (Ctrl/Cmd additive, Shift range, top-view surface), teeth.ts columnOf/bandOf/readingOrderOf/blankTeeth,
                                     #   anatomical/ (lazy chunk: AnatomicalChart, SideTooth, layout, zones, generated toothSideShapes.ts — MIT artwork from
                                     #   React-Advanced-Odontogram, licences in public/licenses/THIRD_PARTY_NOTICES.txt), picker/ (ToothPickerPanel — replaces a dialog's
                                     #   body, never creates a chart, no request without dental_chart:read; PickOnChartButton; ToothPickerDialog for 017)
  components/treatment-plans/        # PlanFormDialog, PhaseDialog, PlannedProcedureDialog, AcceptPlanDialog, CancelPlanDialog, CompleteItemDialog,
                                     # PlanTeethDialog (011 US7 bulk tooth planning), EncounterPlansCard, PatientPlansSection, status.ts (badge variants,
                                     # client editPolicy/planActions mirror of the server's research R6 policy)
  components/documents/              # 012: documents.ts (canSeePrivate/canArchive/isPreviewable/formatSize/precheck, mirrors the server's rules),
                                     # TeethPicker, DocumentUploadDialog (per-file queue, 2 at a time, Retry failed), DocumentViewer (image/PDF
                                     #   preview via object URL, TIFF/DICOM download-only, Edit/Archive/Restore), DocumentEditDialog,
                                     # PatientDocumentsSection (profile), EncounterDocumentsCard, ToothDocumentsCard (dental chart, one tooth selected),
                                     # documents-refresh.ts + DocumentsRefresh.tsx (013: one documents-changed signal for every view of a patient)
  components/perio/                  # 019 (MVP v1.12): metrics.ts (mirror of server shared/perio.ts), layout.ts (ARCH_TEETH, screenSites, TYPICAL_LENGTH_MM),
                                     #   PerioEntryGrid (role=grid of divs, dir=ltr, roving tabindex, event.code keys, probing-order entry, per-tooth save queue with Retry),
                                     #   PerioGraph (SVG on 016 side art, mm scale), PerioSummary (StatCards, live label), PatientPerioSection (profile section id perio);
                                     #   the exam and compare pages (PerioExam, PerioCompare) are React.lazy routes in App.tsx behind perio_chart:read;
                                     # 021 US15: MicrobiologyCard + MicrobiologyDialog (radar SVG, compare) in the hub's Periodontal tab,
                                     #   Perio3DView (React.lazy, WebGL check, lazy `three` import, render on demand, disposes on unmount, lazy glTF export)
  components/intake/                 # 020 (MVP v1.15): intake.ts (mirror of server shared/intake.ts + parseNumber (Arabic-Indic digits, ٫), canReadOnAppointment /
                                     #   canRecordOnAppointment / canRecordInVisit, valueWithUnit, rangeHint, summaryLine), IntakeDialog (nine values, Fasting/Random, live BMI,
                                     #   field checks before sending, patient-file link in a new tab; target = appointment or encounter), IntakeValues (read-only list with units),
                                     #   AppointmentIntakeSection (inside AppointmentDialog — the front desk's only way to the intake), EncounterIntakeCard (in the visit's
                                     #   #step-complaint; the page holds the intake and VisitSummaryCard shows it as a row — no step tick, no warning)
  hooks/useFieldErrors.ts            # server field errors → control `error` props + summary banner
  hooks/usePermissions.ts            # can(resource, action) from the login payload (UI only — the API enforces §20); canFully (scope), isApprover,
                                     # isProvider (013)
  hooks/{useUnsavedChangesGuard,useToothLabelMode}.ts   # 013: leave guard; the chart notation shared across views (localStorage dental.labelMode)
  context/AuthContext.tsx            # 026: nothing in browser storage — restored from the HttpOnly cookie by one silent refresh; logout revokes on the API; listens for auth:session-expired;
                                     # hydrates/resets the preferences store (014)
  context/sessionReturn.ts           # 014: last email in sessionStorage after a session expiry; returnPath (sign-in → the page you were on)
  layout/{AppShell,Sidebar,TopHeader,AuthLayout,LanguageToggle,HeaderPatientSearch}.tsx, navigation.ts   # 264px sidebar (+ Sign out of all devices) +
                                     # 64px header shell with the patient search (014);
                                     # auth ticket card with the language toggle (013)
  pages/*.tsx, pages/dev/Gallery.tsx # screens (FollowUps — 020: /follow-ups, lazy, behind follow_ups:read, nav entry after Waitlist; PerioExam, PerioCompare, AdminClinicalCatalog, Appointments, Waitlist, Encounters, Encounter, TreatmentPlans, TreatmentPlan, EditPatient, AdminRoles, AdminAuditLog,
                                     # AdminBranchSettings, …; 021 US14: AdminClinicalExport (cohort export, behind clinical_data:export_cohort);
                                     # 021 US15: PerioResearch (surface areas, calibration table, Bland-Altman SVGs, lazy Perio3DView; route
                                     #   /patients/:patientId/perio/research, lazy, behind perio_chart:analyze)) + gallery (/dev/gallery) in en/ar
  test/                              # Vitest: ui/, pages/ (incl. Encounter, Encounters, TreatmentPlans, TreatmentPlan), layout/, components/,
                                     # components/dental/, components/treatment-plans/, api/, locales, design-system, tokens, gallery, fonts
client/public/fonts/cairo/           # Cairo 400/500/600/700 (OFL)
client/public/locales/{en,ar}/translation.json
```

## Browser automation (Claude-in-Chrome)

Always drive the extension in the **Windows browser on this machine** only (`isLocal: true`, `osPlatform: Windows`).
Call `list_connected_browsers` first; if a macOS or other non-local browser is listed, `select_browser` the local one —
never use another machine's browser (it cannot reach `localhost`). Re-check `list_connected_browsers` after any
reconnect — the active browser can switch mid-session — and stop (don't fall back to another browser) if the local one
is not connected. Full rule: `docs/rules.md` §11.

## Conventions that are checked on every plan (see constitution for full text)

- DB `snake_case` plural tables; TS `camelCase`; files `kebab-case`; components `PascalCase`;
  enums `UPPER_SNAKE_CASE` (spec Appendix A).
- Every string → `t()` / `req.t()`; every `en` key has an `ar` twin.
- Styling: **token utilities only** (`bg-primary`, `text-md`, `p-ds-5`, `rounded-md`, `shadow-sm`) — no hex/rgb, no Tailwind
  default palette classes (`bg-blue-600`), no arbitrary colour/radius/shadow values; `tokens.test.ts` fails otherwise.
  Logical utilities (`ms-`, `pe-`, `start-`, `border-s`) so Arabic mirrors without `rtl:` overrides; pages use only `components/ui`.
- Every response → `utils/response.ts`; every write → validator; Prisma only in repositories.
- JWT on every non-auth route; RBAC per spec §20; audit every write.
- UUID PKs, `organization_id`/`branch_id` scoping, soft delete, timestamps, §19 indexes.
- Conventional Commits; small commits; backend + frontend for one behaviour in one feature.
- **Minimize steps (`docs/rules.md` §6a)**: a built feature needs a one-or-two-click way in from the screen
  where a user would expect it — a component that exists and is tested but is never mounted on a page is not
  done. Count the clicks on any multi-step flow before shipping it; shorten a flow with no reason for its
  extra steps as part of the same pass, not as a follow-up.

## Known drift

The constitution's *Known drift* list records the remaining deviations (today the clinic refresh lifetime against NIST SP 800-63B-4; `Branch.code` was retired by 006, the free-text Service status by 022). Features 001, 003–008 retired
the rest; architecture tests in both workspaces now fail on raw `res.json`, Prisma outside
repositories, raw form tags, axios outside `api/client.ts`, `en`/`ar` divergence, non-snake_case
tables, and any route whose behaviour deviates from the §20 matrix.

<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
at specs/062-export-quality/spec.md (the feature in progress; it has no plan.md, so read Amendment A at its end first)
<!-- SPECKIT END -->

# 065 — ملاحظات العيادة

المرجع هو تعديل 065 من MVP v1.64. ملفات التنفيذ في `specs/065-clinic-feedback/`. تتضمن الميزة البحث بالوسم والهاتف، وقائمة المرتجعات حسب نطاق الفرع، وقائمة الانتظار أولًا للطبيب، وزر إعدادات المالك، وفاتورة المتابعة الصفرية، ومحادثة الموظفين الخاصة بإذن من المالك. نتائج التحقق في `specs/065-clinic-feedback/quickstart.md`.

# 066 — تسوية الفواتير بعد الدفع

المرجع هو MVP v1.65 §12 القاعدة 49 وبنود المرحلة 15. راجع `specs/066-post-payment-settlement/` قبل العمل. تبدأ اختبارات التنفيذ بمنع الاسترداد الذي يعيد الدين. توثق الخطة موافقة الخصم فوق السقف، والإشعار الدائن وتسوية الرصيد، ومراجعة المالك للاستردادات القديمة.

# 068 — Development database snapshot

MVP v1.67 §24 P24/P58; `specs/068-db-snapshot/`, Phase 17. Owner go/full permission: 2026-11-24.
`server/src/cli/db-snapshot.ts` exports/imports a tar.gz through DATABASE_MIGRATION_URL only, with no Redis/services.
Tables are generated-schema allowlisted, values are database text with bound per-column casts, optional circular links
are restored after parents. Fresh migration catalogues are replaced; application data requires reset. The immutable
audit TRUNCATE guard refuses reset; never disable it. Sealed fields require actual wrapped-key authentication or are
cleared/disconnected/revoked. PG16+ owner/bypass grants explicitly repair INHERIT TRUE. Runbook: render-vercel-dev.md.
Merged `61f0e9e0`; final planner review clear; server gate 79 files / 1,045 tests, typecheck/lint and PG15/16 role checks green.

# 069 — Client data cache

Owner request 2026-11-24; `specs/069-client-data-cache/`, Phase 18; client only, no MVP change. `client/src/api/cache/`:
policy.ts (strategies network-only / network-first / cache-first / stale-while-revalidate / cache-only, presets reference /
settings / record / list / live / money / oneOff, `choosePolicy(traits)`), store.ts (memory only, per tab; scope = token
claims org:user:support, keys add branch + language; tags, volatile, LRU 300 / ~8 MB), strategies.ts, routes.ts
(`CACHED_ROUTES` = catalogues and set-up only, write tags, background writes), changes.ts (write → invalidate + BroadcastChannel
`clinic-data-cache`, tags only), http.ts (the clinic `api` instance's adapter, under the interceptors; raw text kept, each caller
parses its own copy). `hooks/useCachedQuery.ts` (+ `prefetchQuery`); `api.get(url, { cache })` per call. Forgotten in
`clearSession` and AuthContext sign-out / expiry / support end; `test/setup.ts` resets after each test. Recipe: docs/agents/recipes.md.

# 070 — Visit workflow refinements

Owner go 2026-11-24. MVP v1.68 and Phase 19. Completed portions were integrated at the owner's request.
See `specs/070-visit-workflow-refinements/tasks.md` for remaining work and `quickstart.md` for the tests and open decisions.

# 072 — Waiting room and staff activity

MVP v1.70 §8 rule 32 uses the common Table / Cards waiting views and existing role scopes. §13 rule 23 routes committed
arrivals, appointment and visit states, and patient payments to authorized staff through the existing notification bell.
Staff chat adds a recipient cue and sidebar message count. See `specs/072-visit-activity/`.

# 073 — Waiting room filters, recall and receipts

MVP v1.71 §8 rules 26–27 and 32 and §20. Waiting is the default arrival filter in the dashboard and queue drawer.
Today's open visits can be recalled without a state change. Waiting-room actions use the existing grants, and receipt
reprints reuse scoped payment tickets and report events. v1.81 adds *Print visit ticket* to every arrived row: the arrival's
own ticket, printed whatever the patient owes. See `specs/073-waiting-room-actions/`.

# 074 — Clinic workflow follow-up

MVP v1.72 §§8, 12, 13, 20, 28–29. The visit history's statement opens on demand, and waiting-room invoices use the scoped visit billing read.
New visit notifications refresh the visible queue and billing components, and document reads use the common API response. Sick leave remains subject to VD4/VD8.
See `specs/074-clinic-workflow-follow-up/`.

# 075 — Visit clinical progress

MVP v1.73 §§9–10, 12 and 20. The visit groups clinical context, keeps one finding across selected teeth, and shows clinical progress and payment information in the services list. See `specs/075-visit-clinical-progress/`.

# 076 — Both dentitions in visits

MVP v1.77 §10 rule 7. Both visit chart styles show unrecorded tooth positions as display-only, alongside recorded teeth. See `specs/076-visit-mixed-dentition/`.
