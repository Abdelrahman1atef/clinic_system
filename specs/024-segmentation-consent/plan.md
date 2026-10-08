# Implementation Plan: Patient Segmentation and Marketing Consent

**Branch**: `024-segmentation-consent` | **Date**: 2026-10-08 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/024-segmentation-consent/spec.md` (no clarification session — owner asked not to stop; decisions
D1–D18 recorded in the spec). MVP spec amended to **v1.19** (`c0646ae`) before this plan; constitution **1.1.0**
(unchanged).

## Summary

A filter engine over the organisation's active patients (the MVP's eleven fields plus birth month, nationality,
language, branch, upcoming appointment and open treatment plan; relative date operators) compiled into one
parameterised SQL query; live preview with marketing reach per channel; saved, organisation-wide segments
re-evaluated on demand; CSV export with formula guard, audited; one-off **campaigns** from a saved segment on one
channel with Arabic and English content (marketing templates or own text), copied filters and text, sent through 023's
message pipeline by a once-a-minute runner — start, release at most 60 a minute inside a marketing window, one
marketing message per patient per day, an opt-out line, consent checked at start, release and sending — with tracking,
cancel and a completion notification; consent captured at registration, the marketing consent method and history, and
WhatsApp *STOP* replies honoured. Decisions R1–R20 in [research.md](./research.md).

## Technical Context

- **Language/Version**: TypeScript 5.9 (server, Node 24, Express 5), TypeScript 6 (client, React 19, Vite 8).
- **Primary Dependencies**: Prisma 5, PostgreSQL 15, Redis 7 + BullMQ 6.3.8, i18next; react-i18next, Tailwind 4 tokens,
  lucide-react. **None new.**
- **Storage**: one migration `<ts>_segmentation` ([data-model.md](./data-model.md)): 5 new enums + 1 enum value, 3 new
  tables, columns on `messages`, `marketing_consents`, `organizations`, CHECKs, partial unique indexes; no permission
  data step.
- **Testing**: Jest 30 + Supertest against `clinic_system_test` (Redis db 1) — `--runInBand`; Vitest + RTL (jsdom).
- **Target Platform**: Linux/Windows server; evergreen browsers (desktop first, works at 768 px).
- **Project Type**: web application (`server/` + `client/` monorepo).
- **Jobs**: new queue `campaigns` with scheduler `campaign:tick` (`* * * * *`) → `runCampaignTick(now)`, started and
  closed in `server.ts` beside `communication`; messages still go through 023's `messages` queue and worker.
- **Seams (verified in code)**: `message.service.ts` gains `queueCampaignMessage` (beside `queueAutomatic`, reusing
  `renderData` / `sourceOf` / `languageOf`), `send` refuses `marketing` templates, `presentMessage` + `campaign`;
  `message.queue.ts` `processMessage` campaign checks and `reportFailure` early return; `message.repository.ts`
  `SENDING_SELECT` + campaign; `consent.service.ts` `updateConsent` method fields + `optOutByWhatsApp`;
  `webhook.service.ts` `receive` + `incomingOf`; `communication.service.ts` `getSettings` / `updateSettings` marketing
  window; `message-template.seed.ts` `SETS` + marketing; `shared/message-placeholders.ts` `ALLOWED_BY_TYPE.marketing`;
  `shared/channels` `OutgoingMessage.marketing` + `http-sms.ts` sender; `notification.service.ts`
  `notifyCampaign`; `audit.registry.ts` `segments` + `campaigns`; `modules/clinical-exchange/csv.ts` → `shared/csv.ts`.
- **API surface**: 14 new routes ([contracts/endpoints.md](./contracts/endpoints.md)) + 11 changed 023 routes
  (send and resend refusals, the two message lists, template create / update, settings get / put, consent get / put,
  the WhatsApp webhook); no grant changes.
- **Performance Goals**: preview ≤ 2 s at 20 000 patients (SC-001); export of 10 000 rows ≤ 10 s (SC-005); release
  60/min/organisation default without delaying 023 reminders (SC-006).
- **Constraints**: one marketing message per patient per day and one per campaign, enforced by unique keys (SC-003);
  0 campaign messages without marketing + channel consent at sending (SC-002); the machine is short of memory — one
  server Jest run at a time, no dev servers during planning.
- **Scale/Scope**: ≤ 20 000 active patients per organisation, ≤ 10 000 eligible recipients per campaign, ≤ 50 000 export rows.

## Constitution Check

*GATE: passed before Phase 0; re-checked after Phase 1 design — still passing.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; matches MVP | ✅ | §14 rules 1–6 + v1.19 *Segmentation Amendment* (fields, filter table, rules 7–21, endpoints); §13 v1.19 note; §17 rule 6; §18 Campaign / Recipient states; §19 indexes; §20 notes; §21 Segmentation #1–#14; §23 note; App. B. Endpoint paths are the MVP's (`/segments/preview`, `/segments`, `/segments/:id`, `/segments/:id/export`, `/segments/:id/send-message`) plus the amended ones. |
| II | `phases.md` items | ✅ | Phase 5 *Marketing consent management* (⚠ partial since 023 → done) and *Patient segmentation engine*; phases.md note updated (024 in progress). |
| III | i18n | ✅ | `segments.*`, `campaigns.*`, `consent.method.*` etc. (client) and `segment.*`, `campaign.*`, `notification.campaign_*` (server) in en + ar; export headers and value labels in the request language; opt-out lines per message language; Arabic plural forms. |
| IV | Kit only | ✅ | Pages and dialogs from `components/ui` (Select, SegmentedControl, Combobox + Chip, Input, Textarea, Toggle, Checkbox, Table, StatCard/StatsGrid, Modal, Badge, Alert, EmptyState, Pagination); no new primitive; `utils/download.ts` is a helper, not a component. |
| V | Envelope | ✅ | All JSON via response helpers; the CSV through the existing `fileResponse`. |
| VI | Layering, validators, migration, enums | ✅ | Two new modules with the five layer files; the SQL compiler inside `segment.repository.ts` (the only Prisma layer); pure rules in `shared/` (filters, campaign status, marketing, csv, lock); validators on every write (incl. `POST /campaigns/:id/cancel` empty-body check, export body); one recorded migration; 5 Prisma enums + 1 value; `toCsv` moved to `shared/` instead of duplicated. |
| VII | JWT, RBAC, audit | ✅ (one justified exception, as 023) | JWT on all 14 routes; §20 replay (`tests/rbac/matrix.test.ts` ROUTES) + auth CONTRACT entries; campaign routes `requirePermissions(SW, MS)`; writes audited — registry `segments` (create/update/soft delete) and `campaigns` (cancel), self-recorded export (`export` action) and campaign create; runner actions, campaign messages and patient stop replies are not audit entries — Complexity Tracking. No secrets added (the SMS sender name is configuration). |
| VIII | UUIDs, timestamps, scoping, §19 indexes | ✅ | All tables; segments and campaigns organisation-scoped (patients reached through `branches.organization_id`), messages keep the patient's branch; segments soft-deleted; campaigns, recipients and messages never deleted; content and filters copied at creation (snapshot principle); indexes in the migration. |
| IX | Tests | ✅ | Campaign state machine exhaustive (16 pairs) + recipient transitions; filter fixture parity both workspaces; each field/operator evaluated against seeded patients; runner with a fixed clock (window, rate, daily limit, two concurrent ticks); worker skips; every §21 Segmentation case named in `server/tests/segmentation/README.md`; client tests per story. |
| — | Dependencies | ✅ | None. |
| — | Minimize steps (`docs/rules.md` §6a) | ✅ | [contracts/ui.md](./contracts/ui.md) *Entry points*: list 1 click from the sidebar (and from *Patients*), recall segment saved in 3 clicks with a preset, campaign **2** clicks + typing (SC-004 ≤ 3; defaults pre-selected, the send button names the count — no second confirm), export **1**, consent at registration **1**; every new component mounted on a page; quickstart records the counts. |

## Project Structure

### Documentation (this feature)

```text
specs/024-segmentation-consent/{spec,plan,research,data-model,quickstart,tasks}.md, contracts/{endpoints,ui}.md,
checklists/requirements.md
```

### Source Code

```text
server/
  prisma/schema.prisma; prisma/migrations/<ts>_segmentation/migration.sql
  src/shared/{segment-filters,campaign-status,marketing,csv,lock}.ts                  # NEW
  src/modules/segment/*            # NEW (routes, controller, service, repository, validator, constants, segment.export.ts)
  src/modules/campaign/*           # NEW (… + campaign.runner.ts, campaign.queue.ts, segmentCampaignRoutes)
  src/modules/message/{message.service,message.queue,message.repository,message.constants}.ts   # campaign messages
  src/modules/message-template/message-template.seed.ts; src/shared/message-placeholders.ts       # marketing type
  src/modules/consent/*            # method fields, optOutByWhatsApp
  src/modules/webhook/webhook.service.ts                                                       # stop replies
  src/modules/communication/{communication.service,communication.repository,communication.validator}.ts  # marketing window
  src/modules/notification/notification.service.ts                                             # notifyCampaign
  src/modules/clinical-exchange/csv.ts                                                         # re-export shared/csv
  src/modules/audit/audit.registry.ts; src/shared/channels/{types,http-sms}.ts
  src/config/env.ts; src/app.ts; src/server.ts; src/config/locales/{en,ar}/translation.json; .env.example
  scripts/campaign-tick.ts
  tests/segmentation/*, tests/fixtures/segment-filters-reference.json, tests/fixtures/message-placeholders-reference.json,
  tests/rbac/matrix.test.ts, tests/architecture/auth-matrix.test.ts
client/
  src/components/segments/{filters,describe,presets}.ts, {ConditionRow,SegmentPreview,SegmentPatients,ExportSegmentButton}.tsx
  src/components/campaigns/campaignStatus.ts, {CampaignDialog,RecipientsTable,CampaignStatusBadge}.tsx
  src/components/patients/ConsentChoices.tsx; src/components/patients/PatientForm.tsx; src/pages/AddPatient.tsx
  src/components/messages/{ConsentCard,MessageTemplateDialog,SendMessageDialog,MessageHistory}.tsx, {placeholders,channels}.ts
  src/pages/{Segments,SegmentBuilder,Campaigns,Campaign}.tsx; src/pages/{AdminCommunication,Messages,PatientsList}.tsx
  src/api/{segments,campaigns}.ts, src/api/{consent,communication}.ts
  src/utils/download.ts; src/pages/AdminClinicalExport.tsx; src/components/exchange/ExportMenu.tsx
  src/layout/navigation.ts; src/App.tsx; public/locales/{en,ar}/translation.json
  src/test/** (components/segments, components/campaigns, pages, fixtures)
```

**Structure Decision**: the existing web-application layout (`server/src/modules/<m>/`, `server/src/shared/`,
`client/src/{api,components,pages}`); two new server modules, two client component folders, four pages.

## Implementation order

1. Foundation: migration + Prisma models; `shared/` rules (segment filters + fixture + client mirror, campaign status,
   marketing, csv move, lock); env; placeholders `marketing` + fixture; templates seed; locale scaffolding; audit
   registry; message-module campaign plumbing (`campaign_id` selects, `SKIP` keys).
2. US1 filter engine + preview + options (server, then builder client) — the base of everything.
3. US2 saved segments (CRUD, list, reopen) + client list/builder save.
4. US3 export.
5. US4 campaigns: dry run, create, runner (start / release / complete), `queueCampaignMessage`, worker checks, dialog.
6. US5 tracking and cancel (lists, detail, recipients, notifications, pages).
7. US6 consent method + registration; US7 stop replies + opt-out line verification.
8. Polish: §21 coverage map, full suites one at a time, lint, build, browser walk EN/AR (Chrome extension in Brave),
   docs (phases, status report, CLAUDE.md structure, specs/README), merge `--no-ff` into `master`, push both branches.

## Risks the implementers must know

- **Parallel feature 025 (reporting)** is being specified in another worktree from the same `master` (`39b154a`): it
  may also amend the MVP spec to "v1.19" and add a migration. Whoever merges second renumbers the MVP version entry
  (keep both amendments) and keeps migration timestamps ordered; `phases.md`, `specs/README.md`, `CLAUDE.md` will
  conflict textually — merge by hand.
- `ALTER TYPE … ADD VALUE 'marketing'` must not be used by another statement of the same migration (PostgreSQL refuses
  a new enum value inside the transaction that added it) — the seeds run at boot, not in SQL.
- `reportFailure` today notifies the sender of every message with `trigger = null` and `sent_by` set — campaign messages
  match that shape; the early return for `campaign_id` (R12) is mandatory or a failed campaign floods the creator.
- 023's *Resend* copies a message's text and type and checks only the channel opt-in — it must refuse campaign messages
  (409 `message.campaign_not_resendable`, FR-033) or a failed / withdrawn campaign message could be resent past the
  marketing rules; the history hides *Resend* on them.
- `queueCampaignMessage` must treat a `P2002` on `dedup_key` as idempotent when the existing message is this campaign's
  for this patient (two runners), and as *already contacted today* otherwise (R10).
- WhatsApp free-text marketing is refused by Meta outside a 24-hour conversation; real clinics need an approved
  MARKETING template (`whatsapp_template_name`) — the dialog warns; Meta's per-number daily tier (250 / 1 000 / 10 000
  unique users) can fail large campaigns with temporary errors — keep `CAMPAIGN_RATE_PER_MINUTE` modest.
- The filter SQL is the one place with dynamic SQL: every value must be a bound parameter (`Prisma.sql` template), field
  and operator names come only from the validated catalogue — a test sends injection-shaped values.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Runner actions (start, release, complete, system cancel), campaign messages and patient stop replies are not audit entries | Thousands of system rows per campaign; `campaigns`, `campaign_recipients` and `messages` already record what happened and when; a stop reply has no user (`audit_logs.user_id` is required) and is recorded on the consent row with its source and time | Auditing each would bury staff actions; a fake "system user" would misattribute the patient's own choice |
| A second once-a-minute scheduler (`campaign:tick`) | Campaigns must survive restarts, consent changes and cancels without job bookkeeping, and stay out of 023's tick | One delayed job per recipient — cancel / window / consent changes would need to find and remove jobs (023 R4) |
| Raw parameterised SQL for the filter engine | Computed fields (age, visits, balance, upcoming appointment, open plan) in one query at 20 000 patients within 2 s | Prisma `where` + in-memory filtering loads every patient and their invoices per preview |
| Redis lock per organisation in the runner | Saves duplicate work when two runners overlap | Correctness does not depend on it — the unique keys do; a Postgres advisory lock would need a transaction held across message rendering |
| `GET /segments/:id` stores `patient_count` / `counted_at` without an audit entry | The list's "last count" is a computed cache (§14 *Computed*), refreshed by reading, not a user change | Auditing every open would record reads as updates; not storing it leaves the list without counts |
