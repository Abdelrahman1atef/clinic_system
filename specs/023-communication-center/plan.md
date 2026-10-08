# Implementation Plan: Communication Center

**Branch**: `023-communication-center` | **Date**: 2026-10-08 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/023-communication-center/spec.md` (no clarification session — owner asked not to stop; decisions
D1–D11 recorded in the spec). MVP spec amended to **v1.18** (`56e5dd2`) before this plan; constitution **1.1.0**
(webhook exception to the JWT rule).

## Summary

Clinic templates with placeholders (Arabic and English, seeded per organisation); manual messages from the patient
file, appointments, invoices and follow-ups with a live preview; automatic confirmations, 24 h / 2 h reminders,
invoice-issued, overdue and follow-up messages evaluated every minute by a BullMQ tick with a send window,
consent at sending time and database-enforced deduplication; a send worker with retries and exponential backoff;
channel drivers chosen by environment (WhatsApp Cloud API, HTTP SMS gateway, SMTP, log, none, memory under test);
communication history per patient and a branch message log; the patient consent record (§14, brought forward);
stored staff notifications in 021's bell; WhatsApp delivery receipts by a signed webhook. Decisions R1–R16 in
[research.md](./research.md).

## Technical Context

- **Stack**: Express 5, Prisma 5, PostgreSQL 15, Redis 7 + BullMQ 6.3.8; React 19, Vite 8, Tailwind 4 tokens; Node 24
  (global `fetch`).
- **Dependencies**: none new (drivers over `fetch`; e-mail through the existing nodemailer `sendMail`).
- **Storage**: one migration `<ts>_communication` ([data-model.md](./data-model.md)): 6 enums, 5 tables,
  organisation window columns, CHECKs, partial unique indexes, permission DATA STEP.
- **Jobs**: queues `messages` (send, 4 attempts, exponential 1/2/4 min, concurrency 5, limiter 20/s) and
  `communication` (schedulers `communication:tick` every minute, `communication:cleanup` daily), started in
  `server.ts` with billing; crash recovery re-enqueues stale queued messages at boot.
- **Seams**: new `shared/appointment-events.ts` (emitted by `appointment.service.ts` create / reschedule / cancel /
  PUT time change); `registerAlertSource` untouched — the bell merges `GET /notifications`; `seedOrganization`
  call sites (`organization.service.ts`, `permission.service.ts` `provisionAllOrganizations`, `scripts/seed.ts`);
  invoice `patientBalance` for `outstanding_balance`; follow-up "booked" rule reused.
- **API surface**: 18 routes ([contracts/endpoints.md](./contracts/endpoints.md)); no existing grant changes; one
  new pair `message_templates:write`.
- **Targets**: SC-001 (≤ 3 clicks), SC-002 (0 duplicates, scheduler twice), SC-003 (≤ 5 min), SC-004 (0 sends on an
  opted-out channel), SC-005 (≤ 4 attempts; invalid number 1), SC-006 (§21 #1–#12 tested), SC-007 (count ≤ 1 min).

## Constitution Check

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; matches MVP | ✅ | §13 + v1.18 *Communication Amendment* (fields, rules 10–23, endpoints), §14 consent, §6 rule 12 note, §18 Message transitions, §19 indexes, §20 row + notes, §21 #1–#12, App. B. |
| II | `phases.md` items | ✅ | Phase 5: Message templates CRUD, Message sending (manual), Patient communication history, WhatsApp integration (basic), Background job processor (Bull), Automated appointment reminders, System notifications; *Marketing consent management* partly (note). |
| III | i18n | ✅ | `messages.*`, `communication.*`, `consent.*`, `notifications.*` keys en + ar (client and server); notification texts stored as keys; Arabic plural forms; seeded templates in both languages. |
| IV | Kit only | ✅ | Dialogs and pages from `components/ui` (Modal, SegmentedControl, Select, Textarea, Toggle, Chip, Table, FilterBar, Badge, Alert); no new primitive. `NavItem` / `RequirePermission` gain a `fullScope` option (not a primitive). |
| V | Envelope | ✅ | All JSON via response helpers; the webhook challenge via a new `textResponse` helper (no raw `res.send`). |
| VI | Layering, validators, migration, enums | ✅ | Six modules with the five layer files; pure rules in `shared/`; drivers without Prisma; validators on every write (webhook: signature check + payload guard); one recorded migration; 6 Prisma enums. |
| VII | JWT, RBAC, audit | ✅ (one justified exception) | JWT on every route except the signed webhook (constitution 1.1.0); §20 replay + auth CONTRACT entries for all 18 routes; doctor `summary` scope enforced in the service; writes audited via registry (`message-templates`) or self-recorded (`message`, `communication_settings`, `marketing_consent`, `notification`); automatic messages and webhook reports not audited — see Complexity Tracking. Secrets only from env (`WHATSAPP_APP_SECRET`, tokens). |
| VIII | UUIDs, timestamps, scoping, §19 indexes | ✅ | All tables; templates org-scoped, messages branch-scoped; messages never deleted; rendered text snapshotted; indexes in the migration. Read notifications are hard-deleted after 90 days — Complexity Tracking. |
| IX | Tests | ✅ | Message state machine exhaustive; placeholder fixture parity both workspaces; each trigger with a fixed clock; dedup under concurrent ticks; window; retries classification; webhook signature/order; every §21 Communication case; §20 replay; client tests per story. |
| — | Dependencies | ✅ | None. |
| — | Minimize steps (`docs/rules.md` §6a) | ✅ | Entry points and click counts in [contracts/ui.md](./contracts/ui.md): manual send 2–3 clicks (template and channel pre-selected), context sends 2 clicks, notification 1 click; every new component mounted on a page. |

## Project Structure

```text
specs/023-communication-center/{spec,plan,research,data-model,quickstart,tasks}.md, contracts/{endpoints,ui}.md
server/
  prisma/schema.prisma; prisma/migrations/<ts>_communication/migration.sql
  src/shared/{message-placeholders,message-status,rate-limit,appointment-events}.ts, src/shared/channels/*  # NEW
  src/modules/message-template/*      # NEW (+ message-template.seed.ts)
  src/modules/communication/*         # NEW (settings, triggers, tick, seed, communication.queue.ts)
  src/modules/message/*               # NEW (render, send, lists, message.queue.ts, patientMessageRoutes)
  src/modules/consent/*               # NEW (patientConsentRoutes)
  src/modules/notification/*          # NEW (+ notification.listeners.ts)
  src/modules/webhook/*               # NEW (whatsapp)
  src/modules/appointment/appointment.service.ts   # emitAppointmentEvent
  src/modules/{organization/organization.service,permission/permission.service}.ts, scripts/seed.ts   # seedOrganization calls
  src/modules/audit/{audit.registry,audit.constants?}.ts   # message-templates entry, ENTITY_TYPES, patients.selfAudited += consent
  src/config/{env,permissions}.ts; src/utils/response.ts (textResponse); src/app.ts; src/server.ts
  src/config/locales/{en,ar}/translation.json; .env.example
  tests/communication/*, tests/fixtures/message-placeholders-reference.json, tests/migrations/communication-grants.test.ts,
  tests/rbac/matrix.test.ts, tests/architecture/auth-matrix.test.ts
client/
  src/components/messages/{SendMessageDialog,MessageHistory,ConsentCard,MessagesTab,MessageTemplateDialog,placeholders,channels}.tsx|ts
  src/pages/{Messages,AdminCommunication}.tsx
  src/layout/{AlertsBell,navigation}.ts(x); src/components/RequirePermission.tsx; src/App.tsx
  src/components/patients/hub/hubTabs.ts; src/pages/{PatientHub,Invoice,FollowUps}.tsx;
  src/components/appointments/AppointmentDialog.tsx; src/components/billing/BillingTab.tsx
  src/api/{messages,message-templates,communication,consent,notifications}.ts; public/locales/{en,ar}
```

## Implementation order

1. Foundation: migration + Prisma models; `shared/` rules (placeholders + fixture + client mirror, status machine,
   rate limit, events seam, channel drivers); env; permission row + data step; locale scaffolding.
2. US4 templates + settings (seeding, CRUD, admin page) — the other stories need templates.
3. US1 manual send (render, preview, send, worker, history tab, entry points) + US5 consent (same dialog).
4. US3 tracking (lists, resend, failure handling, Messages page).
5. US2 appointment triggers + US6 payment/follow-up triggers (tick, window, dedup).
6. US7 notifications (events seam, bell); US8 webhook.
7. Polish: full suites, lint, build, quickstart walk EN/AR in the browser, docs (phases Phase 5, status report,
   CLAUDE.md structure), merge.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Public `/webhooks/whatsapp` without JWT | The provider cannot hold a user token; delivery receipts need a callback | Polling the provider for each message's status — the Cloud API has no status read endpoint |
| Automatic messages and webhook status reports are not written to the audit log | Thousands of system rows a day; the `messages` row already records who/what/when (status, times, attempts, error) | Auditing each would double every message write and bury staff actions in the audit log |
| Read notifications hard-deleted after 90 days | Notifications are UI state, not medical records (constitution VIII's soft-delete rule targets records) | Soft delete keeps an ever-growing table nobody reads |
| A once-a-minute tick instead of delayed jobs per event | Survives restarts, reschedules, consent and setting changes without job bookkeeping | Delayed jobs must be found and removed on every change and are lost on a clock or queue reset |
