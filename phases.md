# Clinic Management System - Project Phases

## Visit responsibility, emergency takeover and financial approvals (in progress; Batch A, B and initial C/D/F code)
- [ ] Batch A — amend authoritative rules, capture baseline, complete endpoint matrix, and record roadmap/queue entry (plan: `docs/agents/visit-responsibility-implementation-plan.md`)
- [ ] Batch B — additive care-episode schema, backfill and attribution parity
- [ ] Batch C — central action policy and accepted assignment workflows
- [ ] Batch D — clinical/shared-record endpoint enforcement
- [ ] Batch E — exact financial requests and independent decisions
- [ ] Batch F — atomic emergency takeover and continuity
- [ ] Batch G — client capabilities and workflows
- [ ] Batch H — combined verification and gated rollout

This document tracks the progress of the Clinic Management System project based on the MVP Specification v1.
Phases 0–6 are the MVP (features 001–026); Phases 7–11 turn it into a multi-tenant SaaS (features 027–038, from
`docs/saas-docs/`).

## Phase 0 — Product & Domain Design
- [x] MVP Specification
- [x] Domain Model & Entities
- [x] Entity Relationships
- [x] Permission Model
- [x] Workflows & State Machines
- [x] Business Rules & Edge Cases
- [x] Acceptance Criteria
- [ ] Database Schema Design (DDL/Prisma) — partial: the schema grows with each module - 125 models in `server/prisma/schema.prisma` as of 2026-11-06 (it was 13 after feature 003), all as versioned migrations and all tables snake_case plural per App. A; the item stays open as a living one
- [x] API Contract (OpenAPI Spec) — generated from the routes (`npm run openapi` → `docs/api/openapi.json`), compared by `tests/architecture/openapi.test.ts` (audit G13, 2026-11-06)
- [x] Project Rules & Workflow definition

## Phase 1 — Foundation (Estimated: 2-3 weeks)
- [x] Initialize monorepo (server + client)
- [x] PostgreSQL schema + migrations (core) — versioned Prisma migrations (`prisma migrate`), `db push` removed (feature 001)
- [x] Redis connection — audit queue (004), refresh-token sessions, lockout counters and reset tokens (005); caching arrives with 007
- [x] Express app scaffolding + middleware
- [x] Organization & Branch CRUD — layered with validators (feature 001); every route guarded per §20 and `POST /organizations` re-opened for owners, provisioning the six system roles (feature 003); bootstrap via `npm run seed`
- [x] Users & Roles CRUD — permissions / role_permissions / user_roles tables, `PUT /users/:id/roles`, `PUT /roles/:id/permissions`, `GET /permissions`, six system roles per organisation, owner safety rails (feature 003)
- [x] Authentication logic (JWT) — 15-min access token + 7-day opaque refresh token in Redis with rotation and per-user revocation; `/refresh`, `/logout` (single/all), `/forgot-password` (single-use 60-min link by email), `/reset-password`; lockout after 5 failures for 15 min (423); client silent refresh + API-backed sign-out (feature 005)
- [x] Permission middleware (RBAC) — `requirePermission(resource, action)` resolves grants from the DB on every request (401 inactive / 403 no grant / scope qualifier exposed); spec §20 replayed by a data-driven test for all six roles; roles in the JWT (feature 003)
- [x] Audit log middleware — immutable `audit_logs` (DB trigger), automatic capture of writes/login/logout/sensitive reads with before/after diffs (never passwords), BullMQ queue + in-process worker with direct-write fallback, Winston logger, `GET /audit-logs*` for Owner/Admin, admin *Audit log* page with filters/pagination/diffs (feature 004)
- [x] Error handling & validation framework — validators on every write endpoint, `AppError` + global handler, all responses through the envelope (feature 001)
- [x] React app scaffolding
- [x] UI layout & routing skeleton — 264px sidebar + 64px header shell (`layout/AppShell`), auth ticket card, RTL/LTR mirroring (feature 002)
- [x] Login / Auth pages — login, forgot-password and reset-password pages on the auth ticket layout; session-expired notice (feature 005)
- [x] Admin — Organization settings
- [x] Admin — User management UI — role picker on create, role badges, *Edit roles* dialog; new *Roles & permissions* page with an editable resource × action matrix; permission-aware navigation (feature 003)
- [x] Admin — Rooms, Working Hours, Holidays — typed room enums, nested + flat endpoints per §5, overlap/break validation, unique codes/dates, branch rules (single main, protected delete), *Branch settings* page with branches, rooms, weekly hours and holidays (feature 006)
- [x] Localization infrastructure (i18n) — frontend & backend — en/ar parity enforced by tests; validation messages and ErrorBoundary localised (feature 001)
- [x] Design system components — full kit on Tailwind 4 `@theme` tokens (project blue, Cairo): Button, Input, Select, Textarea, Toggle, FormField, Alert, Badge, IconWrapper, Card, StatCard/StatsGrid, PageHeader, Table family, FilterBar, Modal, Pagination, Avatar, Timeline, DetailCard, Toast, EmptyState, Skeleton; gallery at `/dev/gallery`; guards: no raw tags, token-only styling, gallery coverage (feature 002)
- [x] Standardized API response wrapper — enforced by an architecture test; shared axios client on the frontend (feature 001)
- [x] Error Boundary + global error guards
- [x] Test harness (Jest + Supertest / Vitest + RTL) — 30 server suites / 386 tests, 32 client files / 148 tests (the counts when features 001/004/005 were built; the suites have grown since - the current figures are in the hand-off sections of `docs/status-report.md`); isolated `clinic_system_test` DB + Redis DB 1 (features 001/004/005)
- [x] Spec-Driven Development tooling (GitHub Spec Kit) — installed 2026-09-20 (constitution v1.0.0, `specs/README.md` backlog)

## Phase 2 — Patient & Scheduling (Estimated: 2-3 weeks)
- [x] Patient CRUD + Search — layered with validators and typed enums (feature 001); sequence-safe per-organisation numbering with configurable prefix, `/timeline`, `/appointments`, `/balance` (placeholder until 020), `/duplicates`, `POST /search` (feature 008)
  - [x] 013 — *Edit patient* page (`/patients/:id/edit`, same form as registration; required fields stay required on update), phone matching across local and international formats (`patients.phone_normalized`, E.164 with the branch country's dialling code, MVP v1.5 §7 rule 3), status filter *All*, inactive flag on duplicates, `POST /patients/search` no longer audited as a create
- [x] Patient registration page — duplicate pre-check warning, emergency contact, allergies/chronic conditions/medications/tags (feature 008)
- [x] Patient profile page — alerts card (allergies/chronic/medications/no-show), financial summary card (placeholder until 020), quick actions, filterable unified timeline (appointments + audit) (feature 008)
- [x] Appointment CRUD — typed enums, sequence-backed APT numbers, §19 indexes, `rescheduled_from`, own-scope for doctors, optimistic locking (feature 007)
- [x] Appointment state machine — §8 transition table with side effects (check-in/out timestamps, cancel reason + who, no-show counter + patient flag), re-book, reschedule = cancel + linked create (feature 007)
- [x] Calendar views (daily/weekly) — day grid by provider or room, week grid per provider; API `GET /appointments/calendar` (feature 007)
  - [x] 013 — *List* view (date range, provider, room, status, patient filters) and *My schedule* for providers; booking from the profile loads the doctor's slots at once
- [x] Available slots calculation — branch hours minus breaks ∩ provider schedule − holidays − bookings, service/slot duration, Redis-cached 60 s (feature 007)
- [x] Conflict detection (provider + room) — advisory-locked check; owner/admin override for provider double booking; room capacity (feature 007)
- [x] Check-in flow — `POST /appointments/:id/check-in|start|complete|no-show` + dialog actions (feature 007)
  - [x] 013 — *Check in* straight from *Scheduled* (MVP v1.5 §8/§18); *Start visit* only for providers, an in-progress visit is opened instead of refused, the profile shows today's checked-in appointment with *Start visit* and *New encounter* becomes *Walk-in visit*
- [x] Waitlist (basic) — CRUD, Waiting → Contacted → Booked, lazy expiry after preferred date, Waitlist page (feature 007)
- [x] Duplicate patient detection — `GET /patients/duplicates`, `possible_duplicates` on create, registration-form warning with links to the match (feature 008)

## Phase 3 — Clinical (Estimated: 3-4 weeks)
- [X] Encounter CRUD
- [X] Diagnosis management
- [X] Procedure management
  - [X] 013 — *Cancel procedure* in the dialog, tooth number typed in the chart's notation (Universal/FDI/Palmer) with a live tooth-name hint, unsaved visit notes kept through other saves and saved with *Complete visit* / *Book follow-up* (MVP v1.5 §9 rule 10), leave prompt
- [X] Dental Chart backend — 4 tables, 5 enums, `shared/teeth.ts` numbering/anatomy, chart auto-created via `shared/clinical-hooks.ts` on first encounter, manual init, settings (feature 010)
- [X] Dental Chart UI (Odontogram) — SVG odontogram (32 permanent / 20 deciduous), Universal/FDI toggle, patient profile section + encounter modal, tooth-drawing surface picker + condition edit (feature 010)
- [X] Tooth conditions & procedures — status/condition state machines, encounter-linked diagnosis, procedures reconcile a `tooth_procedures` row and resolve conditions via *Resolves conditions* (feature 010)
  - [X] 010 amendment A (MVP spec v1.2) — Palmer labels, whole-mouth summary, multi-select + bulk conditions (`POST /dental-charts/:id/conditions/bulk`), 11 new condition types (feature 010, 2026-09-23)
  - [X] 010 amendment B (MVP spec v1.2) — procedure kinds on tooth procedures and services, existing work drawn on the odontogram (fills, crown rings, veneers, pulp marks, pontics, bridge connectors), extraction → missing / implant → implant (feature 010, 2026-09-23)
- [X] Treatment Plan CRUD — `specs/011-treatment-plans/`: plans, phases, planned procedures, list/summary/detail (feature 011, 2026-09-25)
- [X] Treatment phases & planned procedures — bulk whole-tooth planning (`POST /treatment-phases/:id/procedures/bulk`, FR-027) added (feature 011)
  - [X] 013 — *Cancel item* outside draft (Owner/Admin, confirmed), plan discount field, phase *Move up / Move down*, patient filter on the plans list, controls hidden where the server would refuse
- [X] Treatment plan state machine — draft → presented → accepted → in_progress → completed/cancelled, plus amendment (`POST /treatment-plans/:id/amend`) that closes the original on acceptance (feature 011)
- [X] Link procedures to planned procedures — clinical-hooks v2 (`beforeProcedureSave`/`onProcedureSaved`/`onEncounterCancelled`), odontogram planned layer, patient timeline entries (feature 011)
- [X] Document upload — upload/list/detail/download/edit/archive/restore, privacy (provider/Owner-Admin only), encounter link, patient timeline, dental-chart tooth documents, local storage abstraction (feature 012, `specs/012-documents/`, MVP spec v1.4). ⚠ no DICOM/TIFF preview (download only), no orphan-file sweep, no S3 driver yet
  - [X] 013 — upload dialog keeps failed files with their reason (retry only what can succeed) and confirms success, visit passed from the chart's tooth card, *Type* and *Teeth* columns in the chart notation, one refresh signal across the profile's documents views
- [X] Clinical encounter UI
- [X] Follow-up scheduling
- [x] Dental chart — Advanced style (side view with roots + five-surface top view, per-user *Basic / Advanced* preference) and *Pick on chart* in the procedure, planned-procedure and document dialogs (feature 016, MVP v1.9 — implemented 2026-09-29: artwork ported from React-Advanced-Odontogram (MIT) by a one-off script into a lazy chunk, `chart_style` preference, shared chart contract, Advanced renderer, surface pre-fill, `ToothPickerPanel` in three dialogs)
- [x] Clinical findings — bilingual catalogue (ICD-10-CM K00–K14 + clinic entries), diagnoses / symptoms / signs / chronic conditions with certainty and teeth, *Add to chart* (feature 017, MVP v1.10 — implemented 2026-09-30: `clinical_catalog_items` table (289 seeded entries per organisation: 202 billable ICD-10-CM K00–K14 codes + symptoms, signs, chronic conditions), Arabic-folded search + most-used list, chronic conditions reach the patient in the same transaction (audited), assistants record symptoms and signs on the branch's in-progress visits, `Combobox` in the kit, `AdminClinicalCatalog` page)
- [x] Guided visit — visit steps with ticks, chart embedded in the visit page, visit summary before *Complete visit* (feature 018, MVP v1.11 — implemented 2026-09-30: kit `StepBar` + `useScrollSpy`, six step sections with never-blocking completion marks (`visitSteps`), the dental chart inline and always open (refreshed in place, *Treat* and *Plan procedure* in place, *Mark chart reviewed*), `VisitSummaryCard` with soft warnings and the follow-up card moved into *Summary*; one server line: plan summaries carry `encounter_id`)
- [x] Periodontal charting — dated perio exams, six-site depths / margin / bleeding / pus, mobility and furcation, buccal/lingual graph, compare with the previous exam (feature 019, MVP v1.12 — implemented 2026-09-30: `perio_exams` / `perio_tooth_readings` / `perio_sites` tables with a `perio_chart` read/write/reopen permission data step; shared rules `shared/perio.ts` mirrored in `components/perio/metrics.ts` and checked against one JSON fixture; keyboard-first `PerioEntryGrid` (`role="grid"`, probing-order entry, `+` for 10–15 mm, `-` for a negative margin, B/S/G/X by key position, Arabic-Indic digits) with per-tooth saves that never lose typed values; `PerioGraph` on 016's side-view artwork; `PerioSummary`; complete / Owner-Admin reopen / delete of never-completed drafts; compare page with 2 mm flags; patient timeline entry; *New perio exam* in the visit's *Chart* step; the perio pages and artwork are lazy chunks)
- [x] Clinical depth and patient hub — every clinically meaningful feature of React-Advanced-Odontogram and periodontalchart-online.com, the patient hub (pinned header, tabs, per-tooth history), the appointment ↔ visit cycle with the *Today* board, print / FHIR-CSV-QR exchange / research analytics (feature 021, MVP v1.16 — implemented 2026-10-06: US1–US13 across this branch's earlier sessions (hub, chart/perio depth, the cycle, print/PDF/image export); US14 clinical data exchange (`clinical_exchange` migration, anonymise/FHIR R4/CSV, export routes, import preview/apply/discard through the dental repository); US15 research analytics (`shared/perio-research.ts` — ICC(2,1), Bland-Altman, Pearson, chi-square; microbiology panel; lazy `Perio3DView`). ⚠ a 2026-10-06 browser walk of US14 found and fixed two real gaps: the export menu and the import dialog were built and unit-tested but had no page to open them from — both are now wired into the hub's Chart tab and the perio exam page, and a full export (JSON/CSV/FHIR/XLSX) and a full FHIR import round-trip (upload → preview → apply → audited) were verified live; `qrcode-generator`/`write-excel-file` now load as real lazy chunks. Owner's quickstart walk (T149, all 15 walks × 4 roles × 2 languages) still pending beyond this spot check; no perf seed exists so SC-002/008/012/016/017 are unverified at the spec's data volume; the official HL7 FHIR validator wasn't run (a manual check found and fixed a real `Condition.bodySite` array bug) — see `docs/status-report.md` M29)

## Phase 4 — Finance (Estimated: 2 weeks)

> **Feature 022 `services-billing-payments`** (MVP v1.17) is implemented (T001-T046, 2026-10-07/08), reviewed, walked in the browser and merged into `master` (`f58da8f`); the 2026-10-08 follow-up `bugfix/no-charge-visits` (no empty drafts, *Visits to invoice*, credit due) is merged too (`62c56fc`). Print/PDF buttons remain for the owner's walk.

- [x] Service catalog CRUD
- [x] Service categories
- [x] Invoice generation
- [x] Invoice items management
- [x] Invoice state machine
- [x] Payment recording
- [x] Partial payments
- [x] Patient balance tracking
- [x] Refund processing
- [x] Invoice to Treatment Plan linking
- [x] Billing UI pages
- [x] Patient financial summary

## Phase 5 — Communication & Reports (Estimated: 2-3 weeks)

> **Feature 023 `communication-center`** (MVP v1.18) implemented 2026-10-08 on branch `023-communication-center` and merged into `master`: templates, manual and automatic messages (WhatsApp / SMS / e-mail drivers), reminders, communication history, staff notifications, and the patient consent record brought forward from 024.

> **Feature 024 `segmentation-consent`** (MVP v1.19) implemented 2026-10-08 on branch `024-segmentation-consent` and merged into `master`: the segment builder (17 filter fields, relative dates, live preview with marketing reach), saved segments, CSV export, one-off marketing campaigns through the 023 pipeline (marketing window, 60 a minute, one marketing message per patient per day, opt-out line), campaign tracking and cancel, consent at registration with its method and history, and WhatsApp *STOP* replies.

> **Feature 025 `reporting-dashboard`** (MVP v1.20) implemented 2026-10-08 on branch `025-reporting-dashboard` and merged into `master`: *Today at a glance* and a finance dashboard, the *Reports* page (Revenue, Patients, Appointments, Outstanding) with periods, comparison, branch / doctor filters, role-shaped scopes, CSV downloads and prints.

- [x] Message templates CRUD (023: bilingual defaults per organisation, placeholders checked per type, *Communication* admin page)
- [x] Message sending (manual) (023: send dialog with live preview from the hub, appointment, invoice, Billing tab and follow-up list; consent, recipient, rate limits)
- [x] Patient communication history (023: hub *Messages* tab, branch *Messages* log with filters and *Resend*)
- [x] WhatsApp integration (basic) (023: Meta Cloud API driver, approved templates, signed delivery-receipt webhook; SMS gateway and SMTP drivers; log driver in development)
- [x] Background job processor (Bull) (004 queue + audit worker; 023: `messages` send queue with retries/backoff, `communication` tick every minute + daily cleanup)
- [x] Automated appointment reminders (023: confirmation, 24 h and 2 h reminders, invoice issued, overdue, follow-up — send window, consent at sending time, deduplication)
- [x] System notifications (023: stored notifications in the bell — appointment changes to the provider, failed manual messages to the sender, daily failed-automatic summary)
- [x] Marketing consent management (023: the consent record on the hub's *Messages* tab, honoured by every message; 024: the four choices at registration, how and when marketing consent was given or withdrawn and by whom, WhatsApp *STOP* / *إيقاف* replies, campaigns only to `marketing_opt_in = true`)
- [x] Patient segmentation engine (024: one parameterised SQL query over 17 fields with AND / OR, relative dates, live preview and known values, saved organisation-wide segments, CSV export with formula guard (audited), campaigns with dry run, runner, tracking, cancel and a completion notification)
- [x] Daily dashboard (025: *Today at a glance* on the home page — appointments, patients, money with links; a finance dashboard for the accountant; cached 5 min, invalidated on writes)
- [x] Revenue reports (025: billed vs collected by day / week / month, credit notes, net billed, collection ratio, comparison with the previous period; by doctor (plan invoices attributed), by service / category, by payment method; CSV and print)
- [x] Appointment reports (025: statuses with reschedule moves apart, completion / no-show / cancellation rates over settled appointments, by doctor, reminders sent; the no-show list with *Rebook*)
- [x] Patient reports (025: seen, new vs returning, registrations and conversion, acquisition by referral source; who owes the clinic money with age buckets and *Send payment reminder*)

## Phase 6 — Polish & Pilot (Estimated: 2 weeks)

> **Feature 026 `pilot-readiness`** (MVP v1.21) implemented 2026-10-09/11 on branch `026-pilot-readiness` and merged
> into `master`: cookie sessions with revocation and reuse detection, a hardened front door (CORS allowlist, security
> headers/CSP, IP rate limits, body limits), production bootstrap with no default credentials, observability
> (`/health/ready`, redacted structured logs, optional error tracking, client error reports), an S3-compatible
> storage driver alongside local with a copy tool, encrypted off-site backups with a rehearsed restore drill,
> container images + a single-host deploy/rollback topology, GitHub Actions CI (lint, type-check, both test suites,
> both builds, migration safety, dependency audit, image build) with a Playwright E2E critical path (English +
> Arabic), performance budgets verified at pilot-plus volume, client connection-state banners, an Excel/CSV patient
> import (preview/apply/discard/undo, *Incomplete* patients, previous file number), an in-app Help guide per role, a
> fictional bilingual demo-clinic CLI, and the pilot operator runbooks. Closes every remaining Phase 6 item below
> except the pilot week itself (the owner's).

- [x] End-to-end workflow testing — the MVP §22 23-step critical path automated against the real built images in English, with an Arabic pass of the key screens, run before every merge on the local gate (CI is off by the owner's decision since 2026-10-18) (feature 026)
- [x] Performance optimization — budgets for the busiest reads (patient search, calendar day, Today board, patient hub, dashboard, invoice list) verified at pilot-plus volume (20 000 patients, two years of appointments/visits/invoices); every read within budget, no fix needed; client bundle budget enforced in CI (feature 026, T069)
- [x] Redis caching implementation — day lists + slots (007); patient profile/search (008); dashboard/report caches (025); every cache key now carries the organisation (`cacheKey(orgId, ...)`), a two-organisation test proves no cached read crosses tenants (feature 026)
- [x] Security audit (auth, RBAC, injection) — `docs/audits/2026-10-security-review.md`: every OWASP Top 10 area reviewed with findings, severities and fix links; no Critical/High left open; new architecture tests fail when CORS, unsafe SQL/HTML, cache-key tenancy or `x-forwarded-for` trust are broken (feature 026)
- [ ] UI/UX polish — ⚠️ progress: 013 fixed the 50 audit bugs (`docs/audits/2026-09-27-step-audit.md`), toasts over dialogs, language toggle on sign-in, translated crash screen; 014 took 43 step reductions (header patient search, profile section bar, one-click choices, context defaults, carried context, row and calendar-block actions, series entry) with per-user preferences (MVP v1.6); 015 (power tools) implemented 2026-09-29 on branch `015-workflow-power-tools` (copy hours/holidays, multi-day holidays, sign-in after reset, copy role permissions, next available + shaded cells + drag-to-reschedule, waitlist booking, quick patient in booking, bulk tooth status, Treat, Plan from the tooth panel, signed form on Accept, archive Undo, image markers; MVP v1.7) — pending the owner's manual walk; pilot polish with 024; 026 adds the client connection-state banners (offline / restarting / rate-limited / unexpected, bilingual) and the *Incomplete* patient badge across the hub, list, picker and appointment dialog
- [x] Front-desk intake — visit intake (vital signs, body measures, BMI) recorded on the appointment or in the visit, and the receptionist's follow-up list (feature 020, MVP v1.15 — implemented 2026-10-01: `visit_intakes` table with three CHECKs and an `encounters:record_intake` / `follow_ups:read` permission data step; shared rules `shared/intake.ts` mirrored in `components/intake/intake.ts` and checked against one JSON fixture; `GET/PUT /appointments/:id/intake` and `GET/PUT /encounters/:id/intake` on one record resolved at read time, with service-recorded audit entries; `IntakeDialog` / `IntakeValues`, the *Intake* section of the appointment dialog, the *Intake* card in the visit's *Complaint* step and the summary row (no step tick, no warning); `GET /follow-ups` built from registered sources and the *Follow-ups* page with *Book follow-up*; the patient-file link in the intake dialog) — ⚠ the owner's EN/AR quickstart walk (T029) is pending
- [x] Error handling & edge cases — 013 shows the server's reason on refused deletes/status changes, keeps unsaved edits behind a leave prompt, route-level crash screen; 026 adds the client connection states (offline/restarting/rate-limited/unexpected with a reference), production-safe error tracking and redacted logs
- [x] Data seeding for demo — `node dist/cli/demo-clinic.js [--size small|full] [--reset]`: a fictional bilingual "Demo Dental Clinic" organisation with staff in every role, built through the real services end to end (patients, bookings, visits with findings, a billable procedure and completion, treatment plans, perio exams, invoices/payments/credit notes, a log-channel message, a segment and campaign); refused in production (feature 026, T076)
- [x] User documentation / guide — `docs/user-stories-and-workflows.md` (pre-026); 026 adds the in-app, bilingual, task-oriented Help guide per role (receptionist, doctor, assistant, accountant, owner/admin), reachable in one click from the header and two from any screen to that screen's own topic
- [x] Deployment configuration — container images for the API and the web client, a single-host pilot topology (reverse proxy with TLS, Postgres, Redis, storage, backup job), pinned Node 24, a production environment template, migrations applied on deploy, `deploy.sh`/`rollback.sh`, a bilingual maintenance page during restarts (feature 026)
- [x] Front desk from the tester's notes — the consultation paid at check-in (*Check in and pay*, *Walk-in* on the dashboard, *Register and check in*, payment chip on the Today card), the `invoices:discount` grant with an optional cap, an ID type required with insurance, doctors' own plan invoices, earlier visits folded (feature 037, MVP v1.33; owner decisions D1–D6 of 2026-10-22, `docs/feedback/2026-10-22-reception-notes.md`; merged 2026-10-23)
- [x] Payment before the waiting room — a new appointment status *Awaiting payment*: a check-in waits at the desk while the consultation is due and the paid check-in invoice admits the patient (full patient share by default, or any payment — a clinic setting, on by default), *Let in without payment* with a required reason, the *At the desk — awaiting payment* group on the Today board (feature 039, MVP v1.35; owner decisions of 2026-10-23; implemented on branch `039-payment-before-waiting-room`, merge after review)
- [x] Text suggestions for long text fields — a *Suggestions* button on every long free-text field (visit notes, procedure, finding, chart and plan notes, intake note, booking and waitlist notes, cancellation reasons, periodontal and skin notes, document descriptions, message text, billing notes and reasons): the clinic's ready sentences and each user's own, in both languages, inserted at the cursor or on a new line; *Save current text as my suggestion*; *Administration → Text suggestions* for Owner and Admin; a bilingual starter set per clinic (feature 040, MVP v1.36 §3; owner request 2026-10-23; implemented on branch `040-text-suggestions`, pending merge)
- [x] Waiting-room table — the day's arrived patients as a table ordered by a daily ticket per branch; actions (call the patient, start or open the visit, take payment, patient file, more); file number, name, doctor and room, new or follow-up, arrival, waiting time, status, payment, who checked in and who recorded the fee (payment readers only); *Call patient* with the Owner's call mode — table only, sound, or sound and a waiting-hall screen; the cards stay behind a Table / Cards switch (feature 041, MVP v1.40 §8 rules 24–27; owner request queued by Codex 2026-10-24)
- [x] Pilot blockers — Wave 0 of the 2026-10-25 production readiness audit, engineering part: backups that build, dump one snapshot and restore onto a new server (proven by a local rehearsal), no high advisory in production dependencies, one tooth notation on every screen and print, medical notes as an alert, the backup heartbeat required and backup / disk / readiness alerts, runbooks whose steps work (feature 043, MVP v1.41; merged 2026-10-26, f59e103). The owner items of Wave 0 — legal approval, key custody, the backup bucket, monitors, drills K1/K2, clinician sign-offs — are in `docs/audits/2026-10-25-production-readiness/10-owner-signoffs.md`
- [x] Launch blockers — Wave 1 of the 2026-10-25 production readiness audit: hall-screen links for the waiting-hall TV (no staff session on it), WhatsApp webhooks for hand-connected and Embedded Signup numbers, a card never charged twice (confirmed payments applied, upgrade charges resumed), no *Tax invoice* from the e-invoicing sandbox in production, certificate / queue alerts and a paging webhook, a hardened CI workflow (still off), browser journeys for the front desk and accounts (feature 044, MVP v1.42; merged 2026-10-27 on the owner's go). Three-decimal currencies (FIN-04) follow as feature 045
- [x] Three-decimal currencies — KWD / BHD / OMR / JOD clinics price, bill, collect, report and message in fils: clinic money stored `numeric(13,3)`, computed in the currency's own minor units, validated and shown with its digits; two-decimal clinics unchanged; platform billing stays SAR (feature 045, MVP v1.43 §12 rule 36 — audit FIN-04; merged 2026-10-28 on the owner's go)
- [x] Reception and visit decisions — Wave 2 of the 2026-10-25 audit, the owner's answers of 2026-10-27: an early (or late) arrival is checked in after a warning and moves to today, paid before the visit; a no-show before its time asks first and can be undone (the count lowered); reopening a completed visit leaves its appointment Completed and marks the visit *Edited after completion*; a doctor's day moved or cancelled in one go with the patients told (feature 046, MVP v1.44 §8 rules 28–31, §9 rule 25 — CLN-03, CLN-12, CLN-14; merged 2026-10-29 on the owner's go). Branch access (TEN-02) follows as 047
- [x] Branch access — Wave 2 of the 2026-10-25 audit, the owner's answers of 2026-10-27: a member works in the branches they are assigned to (one default; a header switcher when there are several); calendars, the Today board, waitlists, visit and plan lists, billing lists and reports stop at those branches and actions on another branch's records are refused; the patient file stays clinic-wide; Owner, Admin and Accountant work in every branch (`branches:access_all`); Admin → Users sets *Branches* and *Default branch* (feature 047, MVP v1.45 §6 rule 35 — TEN-02; merged 2026-10-29 on the owner's go)
- [x] Registration polish (clinic feedback 2026-10-27, G1) — the owner's answers of 2026-10-28: a man / woman figure on the Male / Female buttons and as the picture of a patient without a photo (hub header, search results, pre-visit card, the form's photo box, which follows the gender as it is picked; initials when the gender is not recorded or `other`); a date of birth never after today — the form's calendar offers no later day and refuses one before sending, the server compares with the clinic's own day (today accepted after midnight; create, update and import); in Arabic the day's queue is «قائمة الانتظار» and the appointment waitlist «قائمة انتظار الحجز» everywhere, server messages included; the quick registration asks for the gender (feature 048, MVP v1.46 §7 rows and rules 12, 15, §8 rule 18, §21 Patient 6–7; merged 2026-10-29 on the owner's go)
- [x] Setup readiness (owner request and decisions 2026-10-28) — a *Finish setup* list for the Owner and Admins of every clinic: a dashboard card and a bar on every screen until the steps needed before work are done (who treats patients, each doctor's consultation fees, the billing settings saved once, working hours in every branch), then the recommended ones; a fee **not set** is not 0 — only the action that needs a missing setting is refused, with a link to fix it (*Set Dr X's fee first*); a fee of 0 is chosen on purpose (free); the Owner who treats patients is a provider from the start (sign-up question, console checkbox, `bootstrap --owner-is-provider`, *I treat patients myself*); existing clinics whose default fee was 0 are asked once (feature 049, MVP v1.47 §5 SR1–SR9 and the rules it amends; merged 2026-10-29 on the owner's go)
- [x] Reception money (the dentist's feedback of 2026-10-27, G2) — the owner's answers of 2026-10-28: the Receptionist never sees the doctors' income — *Provider income*, the insurer receivables and the insurer-payment list need a new grant *Income — Read* (Owner, Admin, Accountant; a doctor their own), refused by the API, not only hidden; her Billing section is *Invoices* and *My collections*: only the money she recorded today in her branch (by the time it was recorded, never a back-dated payment date), by method, with the cash to hand over and a printable hand-over slip with signature lines; the payment list and the cash summary show her own rows only, while a patient's or an invoice's payments, receipts and the Today board stay whole; *Check in and pay* / *Take payment* unchanged; the accounts desk opens anyone's collections from the cash summary; existing clinics are upgraded by a data step (feature 050, MVP v1.48 §12 rules 22, 25, 37, §20; merged 2026-10-29 on the owner's go)
- [x] Doctor's visit flow (clinic feedback 2026-10-27, G3) — the owner's answers of 2026-10-28: one *Open visit* that starts, resumes or opens a visit (a closed one read-only) and stays after the doctor's work; *Close visit* (was *Complete visit*) on the page and the doctor's own row, kept apart from *Treatment finished*; the doctor's waiting room opens on *Open* beside *Closed visits (n)* and folds *Done* on the cards; one *Diagnosis* section — intake, complaint, signs and symptoms, notes, diagnoses (old `?panel=complaint|findings` links still open it); every service may name the diagnosis it treats (this visit's or an earlier one's, pre-picked by tooth), required when the clinic turns on *Services need a diagnosis* (off by default), a linked diagnosis cannot be removed; one service per tooth, quantity 1 each; *Tooth* and *Linked to* in the Services list; *Visits* (was *Earlier visits*) lists this visit too, with *Add photo or X-ray* per visit (feature 051, MVP v1.49 §5, §8 rules 18 and 27, §9 rules 8, 10, 16, 21, 26–27, §19, §20, §21 Encounter 5–11, §22; merged 2026-10-29 on the owner's go)
- [x] Bill hand-off (clinic feedback 2026-10-27, items 1–3) — the owner's answers of 2026-10-28: on the open visit the doctor presses *Send insurance bill* or *Send cash bill* (one *Send bill* without insurance in force) and the desk collects while the visit stays open — the board's card and waiting table show *Bill sent* with *Take payment*; the route is kept on the invoice (`bill_as`) and the desk can switch it on the draft; services added after the bill was paid go on a supplementary invoice (one draft per visit — owner item A8-2 closed); a visit with an issued invoice that is not credited cannot be cancelled; *Collected by* on each service of the visit (names for the desk, the accounts and the Owner; the doctor sees the state) and *Received by* on every payment table; *Free follow-ups in the window* — after that many review visits the next visit is a new consultation with its fee and a new window (new clinics 1, existing clinics no limit until they choose, recommended in *Finish setup*); new grant *Invoices — Send* (Owner, Admin, a doctor's own visits) (feature 052, MVP v1.50 §5, §8 rules 21 / 27, §9 rules 9, 21, 23, 28, §12 rules 13, 14, 16, 19, 27, 29, 35, 38–39, §15, §19, §20, §21 Encounter 2, Clinic Workspace 12–15, Billing 24–31, §22; merged 2026-10-29 on the owner's go)
- [x] Prescriptions — phase 1a (clinic feedback 2026-10-28, owner decisions 2026-10-28) — the doctor writes and prints a prescription from the visit: a *Prescription* section right after *Diagnosis* (and *Prescribe* on each diagnosis row — section, drug, *Issue and print* = 3 clicks); a per-clinic drug list (30 dental generics seeded insert-only for dental clinics, no controlled drugs; *Administration → Drug list* to add, edit and switch off); several prescriptions per visit, linked to the visit's diagnoses, numbered `RX-YYYY-NNNNN` at issue with a verification code, unchangeable once issued (cancel with a reason, *Correct* = cancel + copy); safety warnings (allergy, cross-allergy, interaction with the patient's medicines, condition, pregnancy text, duplicate class or running course, daily maximum, age, typed drug) that never block but need one recorded *Issue anyway* when high; issue only by a provider with a licence number (licence and specialty on the staff details, the clinic's licence and A5 / A4 paper on the clinic profile); a bilingual A5 print with Latin generic names, directions in the patient's language and a QR; timeline type `prescription`; *Print prescription* in Next steps; the visit summary lists them; grants *Prescriptions — Read / Write / Print* and *Drug Catalog — Write*, module `core.prescriptions` on every plan (feature 053, MVP v1.51 §28 RX1–RX13, RX15, RX20 (timeline), RX22, §3 S1, §5, §6, §7 rule 8, §9 rules 16 and 21, §16 rule 15, §19, §20, §21 Prescriptions, §22, §23, §25 P49 / L1 / registry; merged 2026-10-29 on the owner's go)
- [x] Prescriptions — phase 1b (clinic feedback 2026-10-28, owner decisions 2026-10-28) — prescribing speed: favourite sets as chips above the drug picker (the sets naming the visit's diagnoses first, then the doctor's own, then the clinic's — section, chip, *Issue and print* = 3 clicks), *Save as my set* (at most 50 each), six starter sets seeded insert-only for dental clinics and *Administration → Prescription sets* for the clinic's; a child under 12 dosed from the intake weight of the last 30 days (mg/kg, mL rounded to 0.5, capped at the adult single dose; *Use weight dose*, *Record weight*; sets and repeats dosed again by the server) with child dose warnings; *Repeat* of an earlier prescription into an open visit (checks again, no diagnosis copied); the hub's *Recent prescriptions* card (last three, *Print*, *Repeat*) and the *On course: <drug> until <date>* chip on the hub header and the visit strip; the patient's *No known allergies* (allergy status, backfilled) and pregnancy / breastfeeding flag (female patients, 42 weeks) read by the checks and the print; the Receptionist's *Prescription ready* on the Today board, waiting table and appointment dialog — *Print* and *Send* (today's issued prescriptions of her branches only) — and *Send to patient* as one line of text through the clinic's WhatsApp / SMS / e-mail (seeded `prescription` templates; Meta's approval of the WhatsApp one is the owner's) (feature 053, MVP v1.51 §28 RX14, RX16–RX21 — a 1.51 addition, no rule changed — §7, §9 rules 16 / 21, §13, §19, §20 note (g), §21 Prescriptions 6, 13, 16–19, §25; migrations `20261029160000_prescriptions_speed_enum` + `20261029170000_prescriptions_speed`; merged 2026-10-29 on the owner's go)
- [x] Follow-up policy (feature 054, the tester's scenario and the owner's decisions of 2026-10-30; MVP v1.54 §9 rule 23) — the paid arrival anchors the follow-up window whether or not the doctor opened the visit; the category is fixed on the appointment with the clinic's policy of that day; the owner sets window, follow-ups and fee in one *Follow-up policy* card; the desk sees why (booking, walk-in, check-in, Today chip)
- [x] Treatment sessions (feature 056, the owner's analysis and decisions of 2026-10-30; MVP v1.56 §11 rules 17-19, §9 rule 23) — the doctor's estimate of a plan's visits (reason when raised after acceptance, audited); sessions computed from linked visits and appointments (*Session 2 of 3*); an arrival booked as a session has no consultation fee and never uses a follow-up; *Book session* from the plan
- [x] Pricing agreement (feature 057, the owner's analysis and decisions of 2026-10-30; MVP v1.57 §11 rules 20-22, §12 rule 41) — a plan is priced per session (as always) or at one fixed price chosen at acceptance, billed in full or phase by phase; never billed above the agreed total (credit notes and cancelled invoices free the amount), cash only, visits leave a fixed plan's planned work to the agreement
- [x] Additional cost approval (feature 058, branch `058-additional-cost-approval`, the owner's decisions of 2026-10-30 #4 / #5 / #8 / #9; MVP v1.58 §11 rules 23-26, §12 rule 33) — extra work on an accepted plan goes through three separate events: the doctor's request with the medical reason, the patient's consent (recorded by the doctor, the desk or the Owner; the recorder and the consenter are separate facts; optional signed document) and the financial approval (Owner, Accountant, or a role granted `additional_costs:approve`; never the system Doctor or Receptionist); nothing is billable before both, emergency work recorded before the approval stays off the visit invoice, an approval adds a planned item (per session) or agreement version n+1 (fixed price) once, requests are withdrawn while pending and expire 30 days after the consent; built and gated 2026-11-01, merge on the planner's check (Lane 3)
- [x] A doctor reopens their own finished visit (feature 059, branch `059-doctor-reopen-visits`, MVP v1.59; implemented 2026-10-31, merged 2026-10-31)
- [x] Desk bill alerts (feature 060, branch 060-desk-bill-alerts, MVP v1.60; implemented 2026-10-31, merged 2026-10-31)
- [x] VAT checked at issue (feature 061, branch 061-vat-check-at-issue, MVP v1.61; implemented 2026-10-31, merged 2026-11-01)
- [x] Export quality — every PDF, Excel and CSV complete and correct in Arabic and English, the treatment-plan PDF, the clinic audit-log export, and an export check harness (feature 062, MVP v1.63.16; merged in tranches 2026-11-06 to 2026-11-09, last `210a88aa`)
- [x] Dev clock — development-only header control that simulates a past or future day for the API and the app (feature 055, branch `055-dev-clock`, owner request 2026-10-30; merged 2026-10-31 in fda6c818)
- [ ] Real clinic pilot test — prepared by 026 (bootstrap, demo data, runbooks, go-live checklist, restore drill, Help guide); the pilot week itself (one clinic, five working days, `docs/operations/pilot-exit.md`) is the owner's

---

# SaaS Platform (Phases 7–11)

> Source: `docs/saas-docs/` (owner's SaaS roadmap, 2026-10-08), renumbered 2026-10-12 after the owner split the
> roadmap's 027 in two. Each phase is one roadmap milestone (M2–M6) and ends on its exit criteria. Features are built
> with Spec Kit in order; each amends the MVP spec (v1.22 onwards, versions indicative). Front-ends: `client/` (clinic
> app), `admin/` (platform console), `landing/` (public site), all on the shared `packages/ui` design system.

## Phase 7 — Multi-tenant core (milestone M2)

> **Feature 027 `platform-core`** (MVP v1.22) — implemented on branch `027-platform-core` (2026-10-12; tasks T001–T103 done; merged into `master` 2026-10-14, `4f8613c4`). Exit: two clinics in production without collision or cross-reads; the operator console
> live read-only with lifecycle actions; the platform audit log live.

- [x] Per-organisation numbering — patient, appointment, visit and plan numbers unique per organisation, migration `20261008120000_tenant_numbering` (`bugfix/tenant-isolation`, 2026-10-08)
- [x] Tenant isolation hardening — ⚠️ partial: client-supplied branch ids scoped to the caller's organisation (`bugfix/tenant-isolation`), organisation-prefixed cache keys (026); remaining in 027: organisation required in every clinic-data look-up (architecture test), every client-supplied id checked, jobs iterate organisations, two-tenant suite
- [x] Separate front-end apps and shared kit — root npm workspaces, `packages/ui` (kit, tokens, Cairo), the `admin/` console app; clinic app unchanged (027)
- [x] Platform admin realm — platform administrators outside every organisation, own secret and audience, mandatory second factor, allowed addresses, step-up for risky actions, four roles with a replayed matrix, first owner by a server command (027)
- [x] Platform audit log — every platform request (reads included), immutable; `audit_logs.impersonator_id` ready for 028 (027)
- [x] Tenants console — overview tiles, clinics list with audited CSV export, clinic page (profile, status history, staff metadata, branches, channels, usage, audit); never patient data (027)
- [x] Tenant lifecycle — statuses trialing / active / past_due / suspended / cancelled enforced at sign-in, refresh, every request and every job; suspend / reactivate / cancel from the console; status and plan leave the clinic's own settings; clinic creation moves to the platform through one provisioning routine (027)
- [x] Usage metering — daily per-organisation usage (users, providers, branches, patients, appointments, messages per channel, documents, storage) (027)
- [x] Support tools — find staff by e-mail across clinics, send the reset link, unlock, revoke sessions (027)
- [x] Platform health — readiness of API / database / cache / storage, queues with retry, webhook errors, failed messages per clinic (027)
- [x] Per-tenant messaging channels — encrypted WhatsApp / SMS / e-mail credentials per organisation, platform default only when switched on, webhook routed by phone number id, SSRF guard, fair send queue (027)

## Phase 8 — Commercial controls and growth (milestone M3)

> **Feature 028 `platform-commerce-growth`** (MVP v1.23) and **feature 031 increment A** (public site — numbered 029, then 030, before observability and dark mode took those numbers).
> Exit: plans, limits, entitlements and lifecycle enforced; the public site live with the specialty journey, demand
> capture and demo requests.
>
> *2026-10-14*: 028 started on branch `028-platform-commerce-growth` — spec, clarify C1–C8 (verified online), MVP
> v1.23, constitution 1.4.0. Clarify changes to the roadmap wording: the second factor is required for clinic Owners
> and Admins on **every** plan (not only paid ones); row-level security covers every table carrying clinic data.
>
> *2026-10-17*: 028 implemented on its branch (T001–T113): row-level security with `clinic_app` / `clinic_bypass`
> roles, 20-module registry and entitlements (a live clinic override beats the global flag), plans and limits, flags,
> trials (daily job), Owner/Admin second factor, support sessions (read-only and Owner-approved full), operator
> passkeys, specialty registry, leads, demand and funnel, announcements. Owner walks (passkey on a real device, the
> dev `.env` switch to `clinic_app`) are listed in `docs/status-report.md`.

- [x] Plans, limits and entitlements — plans with bilingual names, prices, limits and module keys; limits enforced on creation with an upgrade hint; per-tenant overrides with reason and expiry (028)
- [x] Module registry — every capability has a module key; entitlement = plan ∩ overrides ∩ organisation specialties ∩ flags, intersected with role grants; menus follow automatically (028)
- [x] Feature flags — global and per tenant, with reason and expiry (028)
- [x] Trials — trial status, length and extension (028)
- [x] Specialty registry — body regions, specialties with lifecycle statuses and bilingual coverage, organisation specialties (028)
- [x] Leads and specialty demand — leads with consent and attribution, lead events, specialty and demo requests, demand view, funnel view, erasure on request (028)
- [x] Support sessions (impersonation) — read-only with a reason and a time box; full only with the clinic Owner's in-app approval; banner and both audit logs (028)
- [x] Announcements — bilingual operator announcements in the clinic bell, by audience and window (028)
- [x] MFA for clinic Owners and Admins — optional for all staff, required for Owners and Admins on every plan (028)
- [x] Passkeys for operators — WebAuthn as an additional, phishing-resistant console factor (NIST SP 800-63B-4; 027 clarify P5) (028)
- [x] Database row-level security — on clinical and personal tables, transaction-scoped clinic setting, audited bypass for jobs / migrations / platform; before a second paying clinic (027 clarify P1, AWS pooled-model guidance) (028)
- [x] Public API — `/api/public/*` with per-address and per-contact limits, a self-hosted proof-of-work bot check on writes (no third-party CAPTCHA), no data echo (031)
- [x] Public site — Arabic-first static site in `landing/` (Astro + React islands): "Hi, Doc" specialty journey, body explorer and specialty list, honest statuses, guided tours, specialty and demo request forms, static specialty pages, pricing, FAQ, legal pages, privacy-first analytics; Lighthouse ≥ 90 in both languages (031)

## Phase 8b — Production observability ✅ *implemented and merged 2026-10-18 (branch `029-production-observability`; MVP v1.24)*

> Ran right after 028, before the public site (now 031-A, renumbered — constitution 1.4.2 and 030 dark mode). Source: `docs/production_logging_playbook_extracted.md`
> (structured extraction of "The Production Logging Playbook"). 026 already built the base (JSON logs, `request_id`
> on every line, access log, redaction, error tracking, immutable audit log); this phase closed the gaps and added the
> central store. Gap audit first (playbook Step 0), then only what was missing. Took feature number **029**.

- [x] Logging gap audit — current logging compared with the playbook's readiness checklist; findings recorded in the spec's research and `docs/operations/logging.md` appendix (observability)
- [x] Log schema completion — `LOG_LEVEL` from the environment, `service` / `env` / `version` (git SHA) on every line, stable `event` names, `user_id` / `organization_id` bound after authentication, logs of background jobs, outbound calls (WhatsApp, SMTP, S3) and security events (observability)
- [x] Central log stack — Loki + Alloy + Grafana as a compose profile next to `deploy/compose.yaml`, disk buffer, low-cardinality labels only (observability)
- [x] Alerts, retention, dashboard — error-rate spike, 5xx ratio, failed-login bursts, logs stopped, dependency failing, volume budget, process crash; 30-day hot retention configurable; dashboards and saved searches by reference (observability)
- [x] Logging safety test — redaction list verified (passwords, tokens, cookies, national ids, patient health data never logged, two real leaks fixed), log-injection test, and the acceptance test: find any request by its reference in under 60 seconds, plus an owner-only production drill (observability)


## Phase 8c — Dark mode ✅ *implemented and merged 2026-10-19 (branch `030-dark-mode`; MVP v1.25)*

> Dark theme across the clinic app, the operator console and the shared `packages/ui` kit. *2026-10-19*: took feature
> number **030** (owner: build and merge every remaining feature) — the public site and every later SaaS feature shift
> by one more (the numbers as they stood on 2026-10-19; what was built: public site **031**, landing experience **033**, subscription billing **032**, data lifecycle and domains **034**, identity
> memberships **035**, second specialty (dermatology) **038**). Spec + clarify (default System, saved per account, images never
> recoloured), MVP v1.25 §3 *Theming Amendment*.

- [x] Dark theme tokens — dark values for every existing `@theme` token (no hex outside the tokens), contrast checked to WCAG AA, `tokens.test.ts` and the design-system tests updated (dark mode)
- [x] Theme choice — Light / Dark / System stored as a per-user preference (`GET/PATCH /users/me/preferences`, preferences store), following `prefers-color-scheme` for System, applied before first paint (no flash), in both `client/` and `admin/` (dark mode)
- [x] Scope rules and gallery — charts, the odontogram, print and PDF reports stay light; RTL unaffected; the component gallery shows both themes (dark mode)

## Phase 9 — Self-service and revenue (milestone M4)

> **Feature 031 increment B** (sign-up, MVP v1.26 — implemented on branch `031-public-site-onboarding`, 2026-10-19) and **feature 032 `subscription-billing`**. Exit: a
> clinic signs up, configures and books its first appointment in ≤ 15 minutes and converts to paid by card; operator
> invoices issued as verified ZATCA Phase 2 e-invoices.

- [x] Self-service sign-up — e-mail verification (24-hour single-use link; SMS later), specialty pre-filled from the journey, trial clinic provisioned automatically and the Owner signed in (031)
- [x] Onboarding checklist — profile, hours and rooms, services, staff, billing, messaging (optional), first patient, first appointment; minutes to the first appointment in the funnel (031)
- [x] Staff invitations — single-use links (72 hours) that set a password and sign the user in; an invitation holds a plan seat (031)
- [x] Subscription billing — subscriptions, plan changes with proration, trial conversion, renewals (032)
- [x] Payment gateway — one KSA-capable gateway (mada, Visa, Mastercard, Apple Pay, tokenised renewals); bank-transfer invoices for yearly and enterprise plans; card data never on our servers (032 — sandbox driver; the real gateway waits for decision D7)
- [x] Dunning — retries on a schedule, Owner notified, read-only after the grace period (032)
- [x] Operator e-invoices — the operator's own tax invoices as ZATCA Phase 2 e-invoices, VAT 15 %, SAR (032 — sandbox provider until ZATCA onboarding)
- [x] Revenue metrics — MRR, ARR, net new MRR, churn, ARPA, trial conversion reconciled to invoices (032)
- [x] Public site experience v2 — dark journey, 2.5D body explorer with label cards and zoom, dental-arch workspace scene from included coverage, real screenshots from the demo clinic, live registry reads, broad not-yet catalogue (033, merged 2026-10-20)
- [x] Public site — layered body figure: original SVG anatomy (skin, skeleton, organs as the selectable regions), a *Skin / Skeleton / Organs* switch, gentle heartbeat and breathing without reduced motion, inside the site's budgets (036)

## Phase 10 — Lifecycle and scale (milestone M5)

> **Feature 034 `tenant-lifecycle-domains`** (MVP v1.30 §25 part 4, branch `034-tenant-lifecycle-domains`) and **feature 035 `identity-memberships`** (renumbered 2026-10-20: the owner's landing experience took 033).
> Exit: whole-tenant export and deletion working; clinic subdomains; doctors with memberships in several clinics.

- [x] Tenant export — whole-tenant JSON/CSV plus files, delivered to the Owner by a short-lived link (034, merged 2026-10-22)
- [x] Tenant deletion — scheduled after the contractual retention period, Owner confirmation and platform-owner step-up; data-subject requests recorded (034, merged 2026-10-22; retention period D10 still a placeholder)
- [x] Tenant domains — clinic subdomains and verified custom domains with automatic TLS; the host never grants access (034, merged 2026-10-22; custom-domain plans D9 still a placeholder)
- [x] Identity memberships — one sign-in for a person, memberships per clinic with roles, a clinic chooser, switching clinics issues a new session (035, merged 2026-10-23; MVP v1.31 §6 rules 28–33)

## Phase 11 — Second specialty (milestone M6)

> **Feature 038 `second-specialty`** (§27; renumbered 2026-10-22: the owner's landing body figure took 036 and the reception decisions 037). Exit: the first non-dental organisation live with design-partner
> clinics.

- [x] Choose the specialty — scored from the demand view (qualified requests, core fit, design partners, market, risk) (038: provisionally **dermatology** by core fit — no pilot demand yet; owner review pending)
- [x] Specialty module — on the existing clinical seams, own tables linked to patient and visit, catalogue seed, module keys and permissions, bilingual templates and PDFs, guided-visit steps (038 dermatology, merged 2026-10-23; MVP v1.34 §27)
- [ ] Design-partner beta — registry status moves beta → available only after the acceptance criteria and the partners' walk (038 ships *beta*; the partners' walk and the move to *available* are the owner's)

## Phase 12 — Clinic e-invoicing (ZATCA) *(feature 063, MVP v1.63; Lane 3; gate green 2026-11-04, partial merge: the insurer split and the emergency switch wait for owner Q1 / Q4)*

> **Feature 063 `clinic-einvoicing`** (finish plan D2, D3, D18). Exit: a VAT-registered clinic can onboard with ZATCA from the app, and every invoice and credit note it issues has a signed e-invoice document, a Phase 2 QR and a report to ZATCA within 24 hours; off until onboarded.

- [X] Onboarding screen — tax details, one-time code, compliance checks, production certificate, renew and revoke; keys sealed (063 US1) *(built and tested in the sandbox; ⚠ real simulation walk is an owner item)*
- [X] Documents and chain — UBL XML, XAdES signature, Phase 2 QR, one gapless chain per unit, cancel refused on issued invoices (063 US2) *(built and tested: 24 concurrent issues stay gapless; dates in Saudi time, R11)*
- [ ] Printed fields per Annex 2 — title, seller block, issue time, includes-VAT statement, QR and test mark print; citizen buyer block, per-line VAT statement, taxable amount per rate and the Phase 1 QR are open (T036, T062, T063)
- [X] Reporting — background report within 24 hours, retries, 20 h / 24 h warnings, rejection and *Credit and reissue* (063 US3)
- [X] Visibility and switch — status panel, document list, XML download, certificate notice, on/off switch, the Owner's emergency switch, Phase 1 for invoices before onboarding (063 US4, US6) *(off per clinic by default; the emergency switch has its button and reason dialog on the e-invoicing page)*
- [ ] ⚠ Insurer share — waits for the owner's answer to Open decision A (per visit or per period, one document per buyer) (063 US5)
- [ ] ⚠ Certificate rule — waits for the owner's answer to Q4 (block vs Phase 1 when the certificate is not valid); the plan follows the recommended default behind one seam
- [ ] ⚠ Real ZATCA simulation walk — owner item: needs the pilot clinic's VAT number and its Fatoora portal login to generate the one-time code; the planner drives the screens with the owner present

## Later (not scheduled)

- [ ] Dedicated database per tenant for an Enterprise contract (D1)
- [x] Branch switcher and per-user branch access — the multi-branch tier (R10) — built as feature 047 (branch access; MVP v1.45 §6 rule 35)
- [ ] Separate worker containers, load balancing and a reporting read replica (growth topology)
- [ ] Interactive sandbox demo tenant; optional 3D anatomy on the public site (D19, D20)
- [ ] Integrations — lab, imaging, pharmacy, NPHIES insurance claims, patient e-invoicing (after tax advice, D15)
- [ ] Departments, care teams and medical-center workflows; hospital modules stay out of scope

## Phase 13 — Compact diagnosis and the consultation record *(feature 064, MVP v1.63.10; Lane 3 for the required-entries rule)*

- [X] Compact visit page — photo or gender figure beside the identity, the financial file type (cash / discount / insurance with a one-click read-only policy) separate from the visit category, one compact intake, complaint / signs and symptoms / diagnosis in one row with the notes below (064 US1-US3) *(client; browser walk pending)*
- [X] No service before the consultation is recorded — `services_need_record` (Owner, off by default): a new service needs a chief complaint, a sign or symptom and a diagnosis; the seeded sign *No signs or symptoms* is the explicit "nothing found" (064 US4, §9 rule 31)

## Phase 14 — Clinic feedback (065، MVP v1.64)

- [X] تحسين بحث المرضى وظهور طلبات المرتجع للموافق المخوّل.
- [X] تقديم قائمة الانتظار وتبسيط إعدادات المالك.
- [X] توثيق المتابعة المجانية بسجل زيارة وفاتورة صفرية.
- [X] محادثة الموظفين النصية وفق صلاحيات المالك وعزل العيادات.

## Phase 15 — تسوية الفواتير بعد الدفع (066، MVP v1.65)

- [x] **15.1** منع الاسترداد الذي يعيد الدين وإتاحة تصحيح خطأ تسجيل الدفعة (§12 قاعدة 49أ).
- [x] **15.2** تسوية المرتجع والخصم بموافقة حسب السقف وبإشعار دائن (§12 قاعدة 49ب–د).
- [x] **15.3** إبقاء رصيد المريض أو تطبيقه على فاتورة أخرى وعرضه في الكشف (§12 قاعدة 49ج–هـ).
- [x] **15.4** التحقق من التقارير المالية وإتاحة مراجعة الاستردادات السابقة للمالك (§12 قاعدة 49هـ).

## Phase 16 — Doctor queue and second arrival (067, MVP v1.66)

- [x] **16.1** The doctor's waiting room as a simple list with one main button per row (§8 rule 32).
- [x] **16.2** A second check-in of a patient already checked in today is confirmed first (§8 rule 33).

## Phase 17 — Development database snapshot (068, MVP v1.67)

- [X] **17.1** Exact owner export/import of all development tables, optional document files, safe refusal/reset and sealed-field handling (merged `61f0e9e0`).
- [X] **17.2** Managed PostgreSQL16 inherited bypass membership, row-count/RLS verification and Render load-data runbook (79 files / 1,045 tests passed).

## Phase 18 — Client data cache (069, owner request 2026-11-24)

- [X] **18.1** Five fetching methods, presets and `choosePolicy` (the helper that picks one), one memory store per tab keyed by clinic, person, branch and language.
- [X] **18.2** The API client keeps catalogue and set-up reads by itself; writes make stale what they touched, in every tab; the patients list uses `useCachedQuery`.

## Phase 19 — Visit workflow refinements (070, MVP v1.68)

Work resumed on the remaining service rules, document workflows and automated verification. See the [completion plan](specs/070-visit-workflow-refinements/plan.md).

- [x] **19.1** Ticket-first visit list and workflow actions.
- [x] **19.2** Focused clinical entry and historical visit/account view.
- [x] **19.3** Tooth-service uniqueness and audited removal before billing. Implemented and verified locally.
- [x] **19.4** Invoice list, visit balances and original payment tickets.
- [ ] **19.5** Review notices, medical reports and provider document assets. Automated checks passed. Planner review and the original live print incident remain open.
- [x] **19.6** Staff-chat alerts and sound.

## Phase 20 — Open record details from rows (071)

- [ ] **20.1** Wire existing clinic and console detail destinations to the shared row interaction and verify access and independent actions.

## Phase 21 — Shared waiting view and audible staff activity (072)

- [ ] **21.1** Common waiting-room layout for scoped staff.
- [ ] **21.2** Scoped notifications for operational events and staff chat, with an unread-chat count.

## Phase 22 — Waiting room filters, recall and receipts (073, MVP v1.71)

- [X] **22.1** Three shared filters, visit actions and receipt printing from the waiting room, with recall during today's open visits.

## Phase 23 — Clinic workflow follow-up (074, MVP v1.72)

- [X] **23.1** Visit history statement action, scoped visit invoices and prints, faster activity refresh, and visit document and prescription fixes.

## Phase 24 — Visit clinical progress (075, MVP v1.73)

- [X] **24.1** Compact visit sections and multi-tooth clinical finding entry.
- [X] **24.2** Numbered service table, collection columns, and doctor-recorded execution progress.
- [X] **24.3** Show permanent and deciduous positions automatically in both visit chart styles (076, MVP v1.77).
- [X] **24.4** Add the Egyptian medical rest recommendation and the review notice PDF download (MVP §29).

## Phase 25 — Country-specific medical rest templates (077, MVP v1.78)

- [x] **25.1** Add Egypt and Saudi Arabia template catalog entries, Owner selection with audit, country-specific guidance, and immutable issued wording snapshots.
- [x] **25.2** Render the selected bilingual layout side by side on one A4 page and cover owner access, selection, snapshot stability and PDF sections with automated checks.

## Phase 26 — Bilingual dental service catalogue (backlog ID pending, MVP v1.80)

- [ ] **26.1** Seed the owner-supplied bilingual categories and services without duplicates; preserve existing clinic values and assign organization-unique `DENT-*` codes.
- [ ] **26.2** Apply SAR reference prices only to SAR clinics; keep unpriced, non-SAR and unresolved-overlap services inactive until locally reviewed.
- [ ] **26.3** Seed existing Render development clinics from the external database connection and deploy the API after its migration.

## Phase 27 — Doctor payment collection default (MVP v1.81)

- [x] **27.1** Grant the system Doctor role Payments Create by default for new and existing clinics; keep invoice creation, refund permissions and custom-role grants separate.

## Completed Feature 078 — Clinic accounting and profitability

- [x] Complete and verify T001–T025, including the two-month journal-backed rehearsal, isolated migrations, server accounting/security suites, the full client regression, typechecks, and production builds. Hostinger VPS deployment and live operational checks remain release-stage work; see `docs/operations/feature-078-release-evidence.md`.

## Unpaid admission and consultation fee visibility (MVP v1.82)

- [x] Expose the required admission reason to the doctor, notify branch-authorized management, and retain the reception consultation invoice alongside the final service bill and PDF. Implementation `29835d87`; owner authorized merge to master on 2026-12-04. 80 focused tests, both typechecks and lints passed. See [analysis and plan](docs/agents/unpaid-admission-plan.md).

- [x] 2026-12-04: Clinical content shows every tab and shared reference status to all clinic users; mutations retain resource permissions (MVP v1.83).
- [x] 2026-12-04: Roles groups expand/collapse individually or together, search opens matching groups, and clinical content permissions are grouped with bilingual guidance. Verified by 17 Roles tests and client typecheck/lint.
