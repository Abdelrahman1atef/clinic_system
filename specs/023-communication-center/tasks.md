---
description: "Task list for 023 communication center"
---

# Tasks: Communication Center

**Input**: `specs/023-communication-center/` — plan.md, spec.md (decisions D1–D11), research.md (R1–R16),
data-model.md, contracts/endpoints.md, contracts/ui.md, quickstart.md. MVP **v1.18** (`56e5dd2`), constitution
1.1.0.

**Tests**: required (constitution IX); write each story's tests first and see them fail.

**Constraints**: one server Jest run at a time (`--runInBand`; the machine is short of memory — never run two full
suites at once); every string in en/ar (server and client); kit components and tokens only; every new route added to
`CONTRACT` (`tests/architecture/auth-matrix.test.ts`) and `ROUTES` (`tests/rbac/matrix.test.ts`) in the task that
creates it (webhook routes to `PUBLIC`); Prisma only in repositories (drivers in `shared/channels` never touch
Prisma); every module has the five layer files; `.withMessage()` with translation keys; tests creating patients
send `gender` and `date_of_birth`; tests never call real providers (memory driver under `isTest`). The migration
comes after `20261008090000_no_charge_visits`.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline on `023-communication-center`: server and client suites, lint and build green on the current
  code (record counts in the scratchpad) — baseline green at 62c56fc (2026-10-08 run: server 166 suites / 3214 tests,
  client 202 files); `server/.env.example` and `server/.env` gain `WHATSAPP_PROVIDER`,
  `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`,
  `WHATSAPP_VERIFY_TOKEN`, `SMS_PROVIDER`, `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER`, `EMAIL_PROVIDER` (example:
  development `log`; production default `none`); `server/src/config/env.ts` declares them (`optional`, enums
  validated fail-fast: whatsapp `none|log|meta`, sms `none|log|http`, email `none|log|smtp`; `meta` requires token,
  phone number id, app secret and verify token; `http` requires URL and key; `smtp` requires `SMTP_HOST`).

## Phase 2: Foundational (blocks every story)

- [X] T002 Migration `server/prisma/migrations/<ts>_communication/` via `npm run prisma:migrate -- --name
  communication` + hand-written SQL appended: enums `MessageTemplateType` (appointment_reminder,
  appointment_confirmation, follow_up, payment_reminder, general, report), `MessageChannel` (whatsapp, sms, email),
  `MessageStatus` (queued, sent, delivered, read, failed, skipped), `MessageTrigger` (appointment_confirmation,
  appointment_reminder_24h, appointment_reminder_2h, invoice_issued, invoice_overdue, follow_up_due),
  `MessageRelatedType` (appointment, invoice, encounter), `NotificationType` (appointment, payment, system, alert);
  models `MessageTemplate` (`message_templates`), `Message` (`messages`), `Notification` (`notifications`),
  `MessageAutomation` (`message_automations`), `MarketingConsent` (`marketing_consents`) exactly as data-model.md
  (column types and lengths quoted there: name varchar(120), subject varchar(200), whatsapp_template_name
  varchar(120), seed_key varchar(80), recipient varchar(255), provider_message_id varchar(128), dedup_key
  varchar(160), title_key/body_key varchar(120), action_url varchar(255), event_key varchar(160), language varchar(2)
  default 'ar'); `Organization.message_window_start` / `message_window_end` varchar(5) defaults '08:00' / '21:00';
  CHECKs: window `^([01][0-9]|2[0-3]):[0-5][0-9]$` and start < end, `offset_minutes >= 0`, `attempts >= 0`,
  `cardinality(channels) between 1 and 3`, language in ('ar','en'); partial unique indexes
  `message_templates (organization_id, type, channel, language) WHERE is_default`, `message_templates
  (organization_id, seed_key) WHERE seed_key IS NOT NULL`, `messages (dedup_key) WHERE dedup_key IS NOT NULL`,
  `notifications (user_id, event_key) WHERE event_key IS NOT NULL`; B-tree indexes from data-model.md; `-- DATA STEP`
  inserting permission `message_templates:write` and granting it (`all`) to existing Owner and Admin system roles
  (pattern `20261001113728_visit_intake` l.70–95). Back-relations on Organization, Branch, Patient, User.
- [X] T003 [P] `server/tests/migrations/communication-grants.test.ts` (pattern `visit-intake-grants.test.ts`):
  data step grants Owner/Admin, nobody else, custom roles none, idempotent.
- [X] T004 [P] `server/src/config/permissions.ts`: `row('message_templates', 'write', true, true, false, false,
  false, false)`; `tests/rbac/role-permissions.test.ts` and the admin count in `tests/rbac/matrix.test.ts` still
  hold (admin = catalogue − 1).
- [X] T005 [P] `server/src/shared/message-placeholders.ts` (R2): `PLACEHOLDERS` (the 12 of §13), `COMMON`,
  `ALLOWED_BY_TYPE`, `extractPlaceholders(body)` (order of first appearance, `{{ name }}` with optional spaces),
  `invalidPlaceholders(body, type)` → `{ unknown[], notAllowed[] }`, `render(text, values)` → `{ text, unfilled[] }`,
  `formatDate(iso, lang)`, `formatTime(hhmm, lang)` (12-hour, `ص`/`م` and AM/PM), `formatAmount(amount, currency,
  lang)` (thousands separators, 2 decimals, `ريال`/SAR map with code fallback), `bodyLimit(channel)` (sms 1 000,
  whatsapp 4 096, email 10 000); fixture `server/tests/fixtures/message-placeholders-reference.json` + test
  `server/tests/communication/placeholders.test.ts`; client mirror `client/src/components/messages/placeholders.ts`
  + copy of the fixture + `client/src/test/components/messages/placeholders.test.ts` (parity).
- [X] T006 [P] `server/src/shared/message-status.ts`: `MESSAGE_TRANSITIONS`, `canMove(from, to)` per data-model.md
  state machine; `server/tests/communication/status.test.ts` exhaustive over all 36 pairs (constitution IX).
- [X] T007 [P] `server/src/shared/rate-limit.ts` `hit(key, limit, windowSeconds)` (Redis INCR + EXPIRE on first hit,
  returns `{ allowed, remaining }`) + `server/tests/communication/rate-limit.test.ts`.
- [X] T008 [P] `server/src/shared/appointment-events.ts` (R6): `AppointmentEvent` type, `registerAppointmentListener`,
  `emitAppointmentEvent` (async, errors logged via `config/logger`, never thrown), `resetAppointmentListeners` for
  tests; unit test `server/tests/communication/appointment-events.test.ts`.
- [X] T009 [P] `server/src/shared/channels/` (R3): `types.ts` (`ChannelDriver`, `OutgoingMessage`,
  `TemporaryChannelError`, `PermanentChannelError`), `meta-whatsapp.ts`, `http-sms.ts`, `smtp-email.ts` (uses
  `shared/mailer.ts` `sendMail`), `log.ts`, `memory.ts` (exported `sentMessages`, `resetChannels`, `failNext(channel,
  'temporary'|'permanent', message)`), `index.ts` `driverFor(channel)` (memory under `isTest`) and
  `channelModes()`; `server/tests/communication/channels.test.ts`: WhatsApp text and approved-template payloads,
  error classification (HTTP 429/5xx/network/130429 temporary; 400/131026 permanent) with `fetch` mocked, SMS
  payload and Authorization, 10 s timeout.
- [X] T010 [P] `server/src/utils/response.ts` `textResponse(res, text, status = 200)` (the only plain-text reply) +
  envelope test allowance in `server/tests/architecture/envelope.test.ts` if it scans helper names.
- [X] T011 Locale scaffolding: server `server/src/config/locales/{en,ar}/translation.json` top-level `message`,
  `message_template`, `communication`, `consent`, `notification` (errors, skip/fail reasons, notification titles and
  bodies with params, Arabic plural forms); client `client/public/locales/{en,ar}/translation.json` `messages`,
  `communication`, `consent`, `notifications`, `nav.messages`, `nav.communication`, `hub.tabs.messages`; parity
  tests stay green.
- [X] T012 Audit wiring `server/src/modules/audit/audit.registry.ts`: entry `{ route: 'message-templates',
  entityType: 'message_template', model: 'messageTemplate', sensitiveRead: false }` (extend the model union);
  `patients` entry `selfAudited` += `consent`; `ENTITY_TYPES` += `message`, `communication_settings`,
  `marketing_consent`, `notification`.

**Checkpoint**: migration applied to dev and test DBs, shared rules green, suites green.

---

## Phase 3: User Story 4 — Templates and automation settings (P2, built first: every other story needs templates)

**Goal**: the clinic keeps its templates and chooses what is automatic. **Independent test**: US4 *Independent Test*.

- [X] T013 [P] [US4] `server/tests/communication/templates.test.ts`: list (Send holders see active only; Write
  holders `active=all`), create/update validation (name 1–120, subject required for email ≤ 200, body length per
  channel, unknown placeholder and not-allowed placeholder refused naming it — 422 `message_template.placeholder_unknown`
  / `message_template.placeholder_not_allowed`, whatsapp_template_name `^[a-z0-9_]{1,120}$` only for whatsapp,
  `is_default` requires `is_active`), `variables` derived, default switch clears the previous default in one
  transaction, deactivating clears default, type/channel change refused once a message uses it (409
  `message_template.in_use`), org scoping, audited create/update (registry), receptionist 403 on writes.
- [X] T014 [P] [US4] `server/tests/communication/settings.test.ts`: `GET /communication-settings` shape (window,
  automations with `template_status` per channel/language, channel modes), `PUT` validation (HH:mm, start < end,
  channels 1–3 distinct, offset ranges: invoice_issued 0–1440, invoice_overdue 1440–129600 in whole days, reminder
  offsets fixed → 422 `communication.offset_fixed`), enabling sets `enabled_at`, disabling keeps it, self-audited
  `communication_settings` diff, Owner/Admin only.
- [X] T015 [P] [US4] `server/tests/communication/seed.test.ts`: `seedOrganization` creates the default templates
  (types × channels × ar/en per data-model.md *Seeds*, `is_default`, `seed_key`) and the six automations with rule
  14 defaults (`enabled_at` set for on-by-default triggers), is insert-only (an edited template is not overwritten,
  a second run adds nothing), and organisation creation calls it.
- [X] T016 [US4] Module `server/src/modules/message-template/` (routes, controller, service, repository, validator,
  constants, `message-template.seed.ts` with the bilingual default bodies — appointment confirmation / reminder with
  `{{patient_first_name}}`, `{{appointment_date}}`, `{{appointment_time}}`, `{{doctor_name}}`, `{{clinic_name}}`,
  `{{branch_phone}}`; follow-up with `{{follow_up_date}}`; payment reminder with `{{invoice_amount}}` and
  `{{outstanding_balance}}`; general with `{{custom_message}}`); routes `GET /` and `GET /:id` behind
  `requireAnyPermission(['messages','send'], ['message_templates','write'])`, `POST /`, `PUT /:id` behind
  `message_templates:write`; mount `/api/v1/message-templates` in `server/src/app.ts`; CONTRACT + ROUTES entries.
- [X] T017 [US4] Module `server/src/modules/communication/` settings part (routes, controller, service, repository,
  validator, constants with `TRIGGER_DEFAULTS` and `TRIGGER_TEMPLATE_TYPE`): `GET`/`PUT /api/v1/communication-settings`
  (window columns on organizations + automation rows), `seedOrganization(orgId)` (templates via message-template
  repository + automations, insert-only) called from `server/src/modules/organization/organization.service.ts`
  `createOrganization`, `server/src/modules/permission/permission.service.ts` `provisionAllOrganizations` and
  `server/scripts/seed.ts`; CONTRACT + ROUTES entries.
- [X] T018 [P] [US4] Client `client/src/api/{message-templates,communication}.ts`; `client/src/components/messages/channels.ts`;
  `client/src/components/messages/MessageTemplateDialog.tsx` (fields, placeholder chips inserting at the cursor —
  only the type's allowed ones, sample preview via `renderSample`, server field errors via `useFieldErrors`);
  `client/src/pages/AdminCommunication.tsx` (templates table + automation cards + send window + channel status, per
  contracts/ui.md); `client/src/layout/navigation.ts` *Communication* (admin section, `message_templates:write`);
  lazy route in `client/src/App.tsx` behind `RequirePermission`; tests
  `client/src/test/pages/AdminCommunication.test.tsx` and `client/src/test/components/messages/MessageTemplateDialog.test.tsx`
  (EN + AR render, placeholder chip insert, refused placeholder error shown, toggle + save calls the API).

**Checkpoint**: templates editable, defaults seeded, settings saved.

---

## Phase 4: User Story 1 — Send a message from the patient file (P1) 🎯 MVP, with User Story 5 — consent (P2)

**Goal**: manual messages with preview, consent respected, history recorded. **Independent test**: US1 and US5
*Independent Test*.

- [X] T019 [P] [US5] `server/tests/communication/consent.test.ts`: GET defaults with `recorded: false`; PUT upsert
  (at least one boolean, each optional), `consent_date` and `updated_by` set, self-audited `marketing_consent` diff,
  Patients Read/Update gates (assistant reads, cannot write; accountant reads), 404 other org's patient.
- [X] T020 [P] [US1] `server/tests/communication/send.test.ts`: preview renders every placeholder from patient,
  branch, organisation, provider and the related appointment/invoice/encounter (EN and AR formats), reports
  `unfilled`, consent and recipient validity; send creates a `queued` message (rendered subject/body, recipient
  canonical, sender, template, related, `template_type`), enqueues it, refuses: opted-out channel (409
  `message.opted_out`), unfilled placeholder (422 with params), body too long, missing/invalid recipient,
  inactive template, template channel mismatch, inactive/deceased patient (409), related record of another patient
  (404), rate limits (30/min user, 10/day patient → 429), Messages Send gates (assistant/accountant 403); manual send
  audited (`message` create without body); `custom_message` filled.
- [X] T021 [P] [US1] `server/tests/communication/worker.test.ts`: `processMessage(id)` with the memory driver: sent +
  `sent_at` + `provider_message_id`; not queued → no-op; consent switched off after queueing → `skipped`
  (`message.skip.opted_out`, §21 #7); invalid recipient → `failed` at once, attempts 1 (§21 #2); temporary error →
  attempts incremented and rethrown; permanent error / last attempt → `failed`, `failed_at`, error kept, sender
  notified (manual only); job options attempts 4, exponential backoff 60 000 (§21 #3, SC-005). *Sender notified* is a
  seam until T036: `server/src/shared/message-events.ts` `registerMessageFailureListener` / `emitMessageFailure` (emitted
  once after a manual message reaches `failed`, never for automatic ones, never rejects — like `shared/appointment-events.ts`;
  in `shared/` so the notification module imports none of the communication modules, research R1); T036 registers the
  notification listener there.
- [X] T022 [US5] Module `server/src/modules/consent/` (`patientConsentRoutes` mounted at
  `/api/v1/patients/:id/consent` before the patients router in `server/src/app.ts`; `forPatient`, `forPatients`,
  `DEFAULT_CONSENT`); CONTRACT + ROUTES entries.
- [X] T023 [US1] Module `server/src/modules/message/` part 1: `message.render.ts` (values from patient, branch,
  organisation, provider, related record; uses `shared/message-placeholders.ts` and invoice `patientBalance`),
  `message.recipient.ts` (WhatsApp → `whatsapp_number` else `phone`, SMS → `phone`, email → `email`; canonical via
  `canonicalPhone(raw, branch.country)`), service `preview`, `send` (rate limits via `shared/rate-limit.ts`, consent,
  insert, enqueue, self-audit), `message.queue.ts` (`messagesQueue()`, `startMessageWorker()`, `closeMessages()`,
  `enqueueMessage(id)` with `jobId` = id, attempts 4, backoff exponential 60 000, concurrency 5, limiter 20/s,
  `processMessage(id, now)`, `UnrecoverableError` for permanent failures, boot recovery of queued messages older
  than 5 minutes); routes `POST /api/v1/messages/preview` and `/send` (`messages:send`); start/close in
  `server/src/server.ts`; CONTRACT + ROUTES entries. Also: migration `20261008110000_message_send_params`
  (`messages.language`, `messages.template_params` — the approved WhatsApp template's language and parameters);
  `messageService.queueAutomatic(input, now, { enqueue })` — the scheduler's entry (first usable channel, default
  template in the patient's language else the other, `dedup_key` → `duplicate`, one `skipped` row with the reason) and
  `enqueueMessages(ids)` for Phases 6–7; a manual send on a channel without a provider is refused (409
  `message.channel_unavailable`).
- [X] T024 [US1] `GET /api/v1/patients/:id/messages` (`patientMessageRoutes`, mounted before patients): newest first,
  paged `{ items, total, skip, take }`; doctor `summary` scope → own patients only (appointment or encounter with
  `provider_id = actor.id`, new repository query) else 403 `message.not_own_patient`, `payment_reminder` bodies
  withheld (`body: null, body_withheld: true`); tests in `server/tests/communication/history.test.ts`; CONTRACT +
  ROUTES entries (the matrix fixture's doctor must have an encounter or appointment with the route's patient so the
  allowed doctor is not refused as *not own*).
- [X] T025 [P] [US1] Client `client/src/api/{messages,consent}.ts`; `client/src/components/messages/SendMessageDialog.tsx`
  (contracts/ui.md: channel SegmentedControl with opted-out/missing reasons, template Select with the patient's
  language first and the preset type's default pre-selected, free text, custom text, debounced live preview,
  unfilled placeholders highlighted, Send disabled when unfilled, toast on queue, `messages-changed` signal);
  `ConsentCard.tsx`; `MessageHistory.tsx`; `MessagesTab.tsx`; tests in `client/src/test/components/messages/`
  (dialog: pre-selection, opted-out channel disabled, unfilled blocks Send, success toast; consent toggles save and
  read-only without Update; history statuses and withheld text; EN + AR).
- [X] T026 [US1] Entry points: `client/src/components/patients/hub/hubTabs.ts` (`messages` after `billing`,
  `can('messages','read')`) + `client/src/pages/PatientHub.tsx` (tab panel; header action *Message* when
  `can('messages','send')`); `client/src/components/appointments/AppointmentDialog.tsx` *Send reminder*
  (scheduled/confirmed); `client/src/pages/Invoice.tsx` *Send payment reminder* (issued with patient balance);
  `client/src/components/billing/BillingTab.tsx` *Send payment reminder* (balance > 0); `client/src/pages/FollowUps.tsx`
  row *Send follow-up message*; tests for each entry point (button shown only with the grant, opens the dialog with
  the right context and preset); click counts per contracts/ui.md (SC-001).

**Checkpoint**: a receptionist sends from the hub in ≤ 3 clicks; history and consent work.

---

## Phase 5: User Story 3 — Every message is tracked (P1)

**Goal**: branch message log, resend, failure visibility. **Independent test**: US3 *Independent Test*.

- [X] T027 [P] [US3] `server/tests/communication/list-resend.test.ts`: `GET /messages` filters (date range, status,
  channel, type, automatic, patient), branch scoping, paging, doctor (summary) 403, assistant/accountant 403;
  `POST /messages/:id/resend` only failed/skipped (409 `message.not_resendable`), new queued message to the
  patient's current recipient with `resend_of_id`, same text, rate limits apply, audited.
- [X] T028 [US3] `server/src/modules/message/` part 2: `listMessages`, `resend`; routes `GET /api/v1/messages`,
  `POST /api/v1/messages/:id/resend` (validator: `id` UUID param; list query validators); CONTRACT + ROUTES entries.
  As built (contracts/endpoints.md): dates are local days of the organisation, `date_to` ≥ `date_from` (422
  `validation.date_order`), an empty filter is no filter; summary scope → 403 `message.log_full_scope`; an automatic
  message skipped before it had a text is written again from its type's default template on resend (409
  `message.resend_no_template` without one); a doctor's resend of a payment message comes back with the text withheld.
- [X] T029 [P] [US3] Client `client/src/pages/Messages.tsx` (FilterBar per contracts/ui.md, `MessageHistory` rows
  with patient link, *Resend*); `NavItem.fullScope` + `RequirePermission fullScope` (via `canFully`) in
  `client/src/layout/navigation.ts` and `client/src/components/RequirePermission.tsx`; nav *Messages* (patients
  section after *Follow-ups*, `messages:read`, `fullScope`); lazy route in `client/src/App.tsx`; tests
  `client/src/test/pages/Messages.test.tsx` (filters call the API, resend, doctor has no nav entry) and the
  navigation/RequirePermission tests for `fullScope`. As built: `messagesApi.list` / `resend`; `usePermissions().canFullyAny`
  (any pair at full scope) behind both `fullScope` flags, `visibleSections(canAny, canFullyAny)`; every filter lives in the
  address (`date_from`, `date_to`, `status`, `channel`, `type`, `automatic`, `patient_id`, `page`) — no date in it = the last
  7 days, a cleared date stays as an empty param (no bound), *Reset* = defaults; an end before the start is refused on the
  page (no request); patient filter = `PatientPicker`, or a chip (fetched by id) with *All patients*; 25 a page.
  `components/messages/useResendMessage.ts` (toast *Message queued again*, a refusal toasts the server's text) is used by
  the page and by the hub `MessageHistory` (Messages Send; reloads on its first page through `messages-changed`);
  `channels.ts` `isResendable` / `MESSAGE_STATUSES`. Clicks: nav → page 1; resend 1; a row → the patient's Messages tab 1.

---

## Phase 6: User Story 2 — Automatic confirmations and reminders (P1)

**Goal**: appointment triggers with window, consent, fallback and dedup. **Independent test**: US2 *Independent Test*.

- [X] T030 [P] [US2] `server/tests/communication/appointment-triggers.test.ts` with a fixed clock and `runTick(now)`:
  confirmation for a future scheduled/confirmed appointment created after `enabled_at` (not for checked-in walk-ins,
  past times, before `enabled_at`); 24 h reminder once at the mark (tick twice and two concurrent `runTick` →
  one row, SC-002), not when booked after the mark, not after cancel / no-show / check-in (§21 #5), reschedule →
  old none, new confirmed and reminded (§21 #6); 2 h reminder only when enabled; send window — 08:30 appointment's 2 h
  reminder sent at 08:00, 07:30's dropped (§21 #10); fallback WhatsApp opted out → SMS (§21 #1), both out →
  one `skipped — opted out` row and no repeat; no recipient → skipped; no default template in the patient's
  language → other language; neither → skipped no_template (§21 #9); same patient two appointments same day → one
  reminder per trigger naming the earlier (§21 #4); trigger switched on → nothing for marks before `enabled_at`
  (§21 #11); inactive patient → none; channel with driver `none` skipped.
- [X] T031 [US2] `server/src/modules/communication/communication.triggers.ts` (R5): candidate queries in the
  communication repository (appointments of each branch dated today..today+2 local, statuses, created_at),
  instant math with `startOfDayInZone` + `start_time`, window check, channel choice, dedup keys
  (`conf:<appointment>`, `r24:<patient>:<date>`, `r2:<patient>:<date>`), insert via message repository with `P2002`
  treated as done, enqueue; `communication.queue.ts` (`communicationQueue()`, `startCommunicationJobs()` with
  schedulers `communication:tick` `* * * * *` and `communication:cleanup` `20 3 * * *`, `closeCommunication()`),
  started/closed in `server/src/server.ts`; `server/scripts/communication-tick.ts --at <ISO>` (runs one tick at a
  given time, for the quickstart). As built: the time zone is `Organization.timezone` (branches have none);
  confirmations read the appointments booked in the last 2 days (any future date), reminders today..today+2; existing
  dedup keys are skipped before rendering; the tick also re-enqueues stale queued messages (`recoverQueued`);
  `runCleanup()` is the cleanup job's entry (empty until T036); run the script with `npx tsx`.

---

## Phase 7: User Story 6 — Payment and follow-up messages (P2)

**Goal**: invoice-issued, overdue and follow-up triggers. **Independent test**: US6 *Independent Test*.

- [X] T032 [P] [US6] `server/tests/communication/billing-followup-triggers.test.ts`: invoice issued (when enabled)
  after the delay only if the patient balance is still > 0, not when paid at the desk, dedup per patient + issue
  date; overdue on the exact day (due date + N days), one message per patient with the total outstanding balance and
  `invoice_amount` = sum of the reaching invoices' balances, patient share only, not again next tick or next day,
  paid before → none, inside the window only; follow-up on `follow_up_date` for completed visits with
  `follow_up_needed`, not when a scheduled/confirmed appointment with the same provider exists on/after the
  visit, inactive patient none.
- [X] T033 [US6] Extend `communication.triggers.ts` and the communication repository with the three triggers
  (dedup `inv:<patient>:<issue date>`, `od:<patient>:<today>`, `fu:<patient>:<follow-up date>`), reusing invoice
  `OPEN_STATUSES` and the follow-up module's "booked" rule (no duplication — export from its repository/service if
  needed). As built: `invoiceService.OPEN_STATUSES` (re-exported); `followUpService.dueFollowUps(org, day)` = the list's
  *Not booked* rows of that day through the shared `rowsOf` (booked = a scheduled/confirmed appointment with the
  visit's provider from the follow-up day on; done = a later completed visit with them).

---

## Phase 8: User Story 7 — Staff notifications (P2)

**Goal**: stored notifications in the bell. **Independent test**: US7 *Independent Test*.

- [X] T034 [P] [US7] `server/tests/communication/notifications.test.ts`: appointment booked / rescheduled /
  cancelled / time-changed by another user → one notification to the provider (none when the provider acts);
  final manual failure → sender; daily failed-automatic summary once per day to Owner/Admin (`event_key`), not when
  zero; list unread first with `unread_count`, rendered in the request language (EN and AR); mark read / read-all;
  another user's notification → 404; count cache cleared on create/read (SC-007); cleanup deletes read > 90 days
  only; self-audited `notification` updates; auth only (no grant). As built: 17 tests, plus a provider move (new
  provider: *New appointment*, old one: *Appointment cancelled*), the per-branch summary, the window wait, inactive
  users skipped; `server/tests/communication/appointment-events.test.ts` + `settleAppointmentEvents`.
- [X] T035 [US7] `server/src/modules/appointment/appointment.service.ts`: `emitAppointmentEvent` in
  `createAppointment` (`created`, or `rescheduled` with `previous` when `rescheduledFrom`), `transition` →
  `cancelled`, `updateAppointment` when date / start time / provider change; existing appointment suites stay green.
  As built: `announce()` after the commit, never awaited (`void`); `reschedule` passes `previous` through
  `createAppointment`'s `opts.previous`; walk-in visit appointments are not announced. `shared/appointment-events.ts`
  gains `settleAppointmentEvents()` (waits for emissions in flight), called by `tests/setup/db.ts` `resetDb` /
  `disconnectDb` so no notification is written after a suite's teardown.
- [X] T036 [US7] Module `server/src/modules/notification/` (routes `GET /api/v1/notifications`, `PUT
  /:id/read`, `PUT /read-all`; `create`, `createForUsers`; count cache `remember('notif:count:<user>', 60, …)` +
  `invalidatePrefix`; `notification.listeners.ts` registering the appointment listener, imported by
  `notification.routes.ts`; daily summary called from `runTick`; cleanup job; validators: `id` UUID param, list
  query `unread`/`skip`/`take`, an empty-body check on `read-all`); CONTRACT + ROUTES (self-service `[]`) entries.
  As built (contracts/endpoints.md *Notifications*): `params` store names in both languages + `YYYY-MM-DD` / `HH:mm`,
  rendered with `req.t` and `formatDate` / `formatTime` (`escapeValue: false`); only active members are notified;
  `notification.listeners.ts` also registers the message-failure listener (`event_key` `message-failed:<id>`); both
  PUTs refuse a body (`checkExact`, `validation.no_body`); `communication.triggers.ts` `runFailedSummaries(now)` (every
  active organisation, first tick inside its window, yesterday's automatic messages **created** that day and now failed,
  per branch to that branch's active Message Templates Write holders via `permissionService.holdersOf`, Redis mark
  `comm:failed-summary:<org>:<day>`; `TickResult.notifications`); `runCleanup(now)` deletes read ones > 90 days.
- [X] T037 [P] [US7] Client `client/src/api/notifications.ts`; `client/src/layout/AlertsBell.tsx`: one count (alerts +
  unread), notifications section above alerts, click marks read and navigates, *Mark all as read*, same 30 s poll;
  test `client/src/test/layout/AlertsBell.test.tsx` updated (counts, mark read, read-all, EN + AR). As built:
  `notificationsApi.list` / `markRead` / `markAllRead` (type `NotificationItem`); each poll sends one
  `GET /notifications?take=10` next to the alerts request; a read is shown at once (optimistic, a poll already on its way
  is ignored) and a refusal reloads; unread rows bold with a dot and an icon-only *Mark as read* (also for a notification
  without `action_url`, which is not a link); time ago via `utils/date.ts` `timeAgo` (`Intl.RelativeTimeFormat`). The
  bell test is new (`AlertsBell.test.tsx`); the shell tests (AppShell, Sidebar.021, TopHeader.021) mock the notifications
  API. `pages/Appointments.tsx` now reads `?date=…&appointment=…` (opens that day and the appointment's dialog, then clears
  the address) so an appointment notification lands on its appointment — 1 click from the bell.

---

## Phase 9: User Story 8 — WhatsApp delivery receipts (P3)

**Goal**: signed webhook updates statuses. **Independent test**: US8 *Independent Test*.

- [X] T038 [P] [US8] `server/tests/communication/webhook.test.ts`: GET verification (token match → challenge as
  text; mismatch 403); POST with a valid signature updates sent → delivered → read with times, read before delivered
  → read and later delivered ignored (§21 #12), failed report → failed with the provider reason; wrong/missing
  signature 401, nothing changes; unknown ids ignored; 404 when `WHATSAPP_PROVIDER` is not `meta` (env override in
  the test). As built: 13 tests, also several reports in one payload, a signed non-object body (400), no audit entry,
  the sender of a manual message told, the pure `signatureMatches` / `reportsOf`.
- [X] T039 [US8] Module `server/src/modules/webhook/` (routes, controller, service, repository → message repository
  calls, validator = signature + payload guard); mounted in `server/src/app.ts` **before** `express.json()` with
  `express.raw({ type: 'application/json', limit: '1mb' })`; HMAC-SHA256 with `crypto.timingSafeEqual`; `PUBLIC`
  list in `tests/architecture/auth-matrix.test.ts`. As built (contracts/endpoints.md *WhatsApp webhook*): 404 → 401 →
  400 order; `processed` = reports that changed a message; matched to WhatsApp messages only; conditional moves
  (`message.repository` `moveDeliveryStatus`, retried after a concurrent change) with the report's `timestamp`; failed
  reason `message.fail.provider: WhatsApp <code>: <title>`; a manual message failed by a report emits
  `emitMessageFailure` (its sender is notified); new keys `webhook.invalid_signature` / `verification_failed` /
  `invalid_payload`.

---

## Phase 10: Polish & cross-cutting

- [ ] T040 §21 Communication coverage check: every case #1–#12 has a named test (list in
  `server/tests/communication/README.md` mapping case → test); SC-002 concurrency test (two parallel `runTick`);
  SC-003 noted as met by the one-minute tick (a reminder is created by the first tick after its due time).
- [ ] T041 Full server suite (`npm test`), lint, build; full client suite, lint, build — one run at a time; fix
  everything.
- [ ] T042 Quickstart walk in the browser (Chrome extension, Brave) EN and AR per quickstart.md with the log drivers;
  fix what the walk finds; screenshots of the send dialog and the admin page in the scratchpad.
- [ ] T043 Docs: `phases.md` (tick the seven Phase 5 items; *Marketing consent management* stays unticked with a ⚠
  note: the consent record done, campaigns in 024), `docs/status-report.md` (023 section: built, verified, owner to
  test — real WhatsApp/SMS providers, webhook URL), `CLAUDE.md` project structure (023 modules, shared files, client
  components), `specs/README.md` 023 row ✅; commit, merge `--no-ff` into `master`, push both branches.

---

## Dependencies & execution order

- Phase 1 → Phase 2 → Phase 3 (US4) → Phase 4 (US1 + US5) → Phase 5 (US3) → Phase 6 (US2) → Phase 7 (US6) →
  Phase 8 (US7) → Phase 9 (US8) → Phase 10.
- US4 first because templates and seeding are needed by every sending path; US2/US6 need the send worker from US1;
  US7 needs the worker's final-failure hook (US1) and the tick (US2); US8 needs sent messages (US1).
- Within a phase, tests ([P]) are written first and fail; then the module; then client.

## Parallel opportunities

- Phase 2: T003–T010 are independent files ([P]); T002 first, T011–T012 after.
- In each story: the server test file and the client task are [P] with each other; server module tasks are
  sequential (shared files).
- Subagents may take one story's server part and another's client part at the same time; server suites never run
  concurrently.

## Implementation strategy

MVP = Phases 1–4 (templates + manual send + consent + history): the clinic can message patients with a record.
Then tracking (5), automation (6–7), notifications (8), receipts (9), polish (10). Each phase ends with its suite
green and a commit.
