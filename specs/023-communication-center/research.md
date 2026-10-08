# Research: Communication Center (023)

Decisions R1–R16, checked against the code on `master` at `62c56fc` (survey 2026-10-08). Code facts that shaped
them:

- `messages:read` (doctor `summary`) and `messages:send` already exist in `config/permissions.ts` (l.103–104, since
  003) — every organisation's system roles hold them; only `message_templates:write` is new.
- BullMQ 6.3.8: `shared/queue.ts` (`queueConnection`, `queueName` suffixed by `NODE_ENV`); audit worker + billing
  scheduler (`upsertJobScheduler`, `billing.queue.ts`) started only in `server.ts`, closed on shutdown. Tests use real
  Redis db 1 and call job functions directly (`markOverdue()`); no inline mode.
- No appointment event seam (`shared/clinical-hooks.ts` has encounter/procedure hooks only); seams are registered by
  side-effect imports in `*.routes.ts`.
- Alerts (`user.alerts.ts` `registerAlertSource`, `GET /users/me/alerts`) are derived; the bell polls every 30 s
  (`POLL_INTERVAL_MS`, `todayGroups.ts`).
- Patients: `phone`, `whatsapp_number`/`whatsapp_normalized`, `email`, `preferred_language` (`en`/`ar`), `status`
  (`active`/`inactive`/`deceased`; no `deleted_at`). `canonicalPhone(raw, country)` with `Branch.country`.
  `Branch.phone`, `Branch.timezone`, `Organization.currency`.
- Settings pattern: columns on `organizations` + self-audited `entity_type` (billing settings).
- Per-organisation seeding: `seedOrganization` called from `createOrganization`, `provisionAllOrganizations` (boot)
  and `scripts/seed.ts`, insert-only.
- Architecture tests: five files per module; Prisma only in repositories; envelope helpers only; `.withMessage()`
  with keys; auth CONTRACT + PUBLIC lists; §20 replay `ROUTES` inline in `tests/rbac/matrix.test.ts`; admin holds
  catalogue − 1 grants.
- No rate limiting exists (`express-rate-limit` absent); the login lockout uses Redis counters.

## R1 — Modules

**Decision**: six server modules, each with the five layer files:
`message-template` (templates CRUD, placeholder validation, `message-template.seed.ts` data),
`communication` (settings + automations, the tick, seeding, `communication.queue.ts`),
`message` (preview, send, resend, lists, rendering, `message.queue.ts` send worker, `patientMessageRoutes`),
`consent` (`patientConsentRoutes` — `/patients/:id/consent`),
`notification` (list/read, `notification.service.create`, `notification.listeners.ts`),
`webhook` (`/webhooks/whatsapp`).
Pure rules in `shared/`: `message-placeholders.ts` (catalogue, per-type allowed set, extract, render with values),
`message-status.ts` (state machine), `channels/` (driver port + `meta`, `http`, `smtp`, `log`, `memory`, `none` —
no Prisma), `rate-limit.ts` (Redis fixed-window counter), `appointment-events.ts` (seam, R6).
Imports go one way: `communication → message → (message-template, consent, notification, invoice, …)`;
`notification` imports none of them.
**Alternatives**: one big `communication` module — rejected (a 2 000-line service; the layering test wants modules
by resource).

## R2 — Placeholders and rendering

**Decision**: `shared/message-placeholders.ts` holds `PLACEHOLDERS`, `ALLOWED_BY_TYPE`, `extractPlaceholders(body)`
(order of first appearance, used for `variables` and WhatsApp parameters), `render(text, values)` (unknown or
missing → left as `{{x}}` and reported in `unfilled`). The message service builds `values` from the patient,
branch, organisation, provider and related record. Formats: dates Gregorian with month names in the template's
language and Latin digits (`ar-u-ca-gregory-nu-latn` / `en-GB`, weekday + day + month + year), times 12-hour
(`10:30 ص` / `10:30 AM`, the product default), amounts `1,250.00` + currency name (`ريال` / `SAR`, small map with the
code as fallback). Names use the `_ar` fields in Arabic when present. Mirrored in
`client/src/components/messages/placeholders.ts`; both tested against `tests/fixtures/message-placeholders-reference.json`.
**Alternatives**: Arabic-Indic digits — rejected for consistency with phone numbers and amounts in the same text;
Hijri dates — the clinic books in Gregorian.

## R3 — Channel drivers

**Decision**: `ChannelDriver { channel; mode: 'meta'|'http'|'smtp'|'log'|'memory'|'none'; send(msg): Promise<{
provider_message_id?: string }> }` — throws `TemporaryChannelError` (429, 5xx, network, timeout 10 s) or
`PermanentChannelError` (other 4xx, invalid recipient). `driverFor(channel)` reads `WHATSAPP_PROVIDER`,
`SMS_PROVIDER`, `EMAIL_PROVIDER` (default `none`; `.env.example` development `log`; under test always `memory`
with an exported `sentMessages` outbox and `failNext(kind)` to script failures).
- WhatsApp `meta`: `POST {WHATSAPP_API_URL}/{WHATSAPP_PHONE_NUMBER_ID}/messages` with `Authorization: Bearer`;
  text `{ messaging_product:'whatsapp', to, type:'text', text:{ body } }` or, with `whatsapp_template_name`,
  `{ type:'template', template:{ name, language:{ code }, components:[{ type:'body', parameters:[{type:'text',
  text}…] }] } }` using the template's `variables` order. Meta errors 130429/131048/131056 and HTTP 429/5xx are
  temporary. Global `fetch` (Node 24) — no SDK.
- SMS `http`: `POST SMS_API_URL` JSON `{ to, message, sender: SMS_SENDER, reference: <message id> }`, `Authorization:
  Bearer SMS_API_KEY`; response `id` → `provider_message_id`.
- E-mail `smtp`: the existing `sendMail` (nodemailer); requires `SMTP_HOST`.
- `log`: logs `[message] <channel> → <recipient>: <first 80 chars>` and returns a synthetic id.
**Alternatives**: Twilio/Unifonic SDKs — rejected (a dependency per vendor; the HTTP driver covers JSON gateways,
vendor adapters can follow).

## R4 — Queues and the tick

**Decision**: two BullMQ queues, started in `server.ts` beside billing and closed on shutdown:
- `messages` (`queueName('messages')`): one job per message id (`jobId` = message id, so a duplicate enqueue is a
  no-op), `attempts: 4`, `backoff: { type: 'exponential', delay: 60_000 }` (1, 2, 4 minutes), concurrency 5,
  `limiter: { max: 20, duration: 1000 }`. `processMessage(id, now)` re-reads the row, returns if not `queued`,
  re-checks the patient (active) and the channel's consent (→ `skipped`), validates the recipient (→ `failed`, no
  retry), calls the driver, sets `sent` + `sent_at` + `provider_message_id`; a temporary error increments
  `attempts` and rethrows; a permanent one (BullMQ `UnrecoverableError`) or the last attempt sets `failed` +
  `failed_at` + `error_message` and, for a manual message, notifies its sender (R11).
- `communication` (`queueName('communication')`): job schedulers `communication:tick` (`* * * * *`) →
  `runTick(now)`; `communication:cleanup` (`20 3 * * *`) → delete read notifications > 90 days.
On boot, queued messages older than 5 minutes without a job are re-enqueued (crash recovery, `jobId` dedupe).
Tests call `processMessage` and `runTick(fixedNow)` directly with the memory driver; one end-to-end test starts the
workers like `startAudit()`.
**Alternatives**: one delayed job per reminder at booking time — rejected (every reschedule/cancel/consent change
would have to find and remove jobs; a restart or a clock change loses them; the tick re-reads the truth every minute).

## R5 — Trigger evaluation (`communication.triggers.ts`)

**Decision**: `runTick(now)` loops the organisations with at least one enabled automation, then their branches
(time zone, window); for each enabled trigger it lists candidates, builds the dedup key, picks the channel, renders,
and inserts with the unique `dedup_key` (a `P2002` is "already done"), then enqueues the inserted ids.
- Appointment start instant = `startOfDayInZone(date, tz)` + `start_time` minutes (`shared/time.ts`). Candidates:
  appointments of the branch dated today..today+2 (local), status scheduled/confirmed, patient active.
  - confirmation: `created_at ≥ enabled_at`, `created_at ≥ now − 2 days`, start > now + 15 min.
  - 24 h: start − 24 h ≤ now < start − 2 h, `created_at ≤ start − 24 h`, start − 24 h ≥ enabled_at.
  - 2 h: start − 2 h ≤ now < start − 15 min, `created_at ≤ start − 2 h`, start − 2 h ≥ enabled_at.
- invoice issued: open invoices with `patient_balance > 0`, `issued_at ≤ now − offset`,
  `issued_at ≥ max(enabled_at, now − offset − 24 h)`.
- overdue: open invoices with `patient_balance > 0` and `due_date = today − days` (local); grouped per patient;
  skipped when today's window start < enabled_at.
- follow-up: completed encounters with `follow_up_needed`, `follow_up_date = today`, patient active, and no
  scheduled/confirmed appointment of the pair dated on or after the encounter date (the follow-up module's
  "booked" rule).
- Window: nothing is created while the branch's local time is outside [start, end); the conditions above already
  drop what expired.
- Channel choice at creation: the first channel of the trigger's order whose driver is not `none`, whose consent is
  on, with a usable recipient and a default template (patient language, else the other); none → one `skipped` row
  with the most specific reason (opted out > no recipient > no template). The worker re-checks consent at sending.
Dedup keys: `conf:<appointment id>`, `r24:<patient>:<date>`, `r2:<patient>:<date>`, `inv:<patient>:<issue date>`,
`od:<patient>:<today>`, `fu:<patient>:<follow-up date>`.

## R6 — Appointment events seam

**Decision**: `shared/appointment-events.ts`: `registerAppointmentListener(fn)`, `emitAppointmentEvent(event)`
(listeners run after the response path, errors logged, never thrown). `appointment.service.ts` emits `created`
(from `createAppointment` without `rescheduledFrom`), `rescheduled` (with `previous`), `cancelled` (from
`transition` → cancelled), and `updated` when PUT changes date, time or provider. The event carries `{ id,
branch_id, organization_id, patient_id, provider_id, date, start_time, status, actor_id, previous? }`. The
notification module registers the listener (side-effect import in `notification.routes.ts`).
**Alternatives**: the tick diffing appointments — rejected (no record of who changed what).

## R7 — Consent

**Decision**: module `consent`; `GET` returns defaults with `recorded: false` when no row; `PUT` upserts, sets
`consent_date = now`, `updated_by`; self-audited (`entity_type: 'marketing_consent'`, entity id = patient id, diff);
`consent` added to the `patients` registry entry's `selfAudited`. `consentService.forPatients(ids)` for the tick and
`forPatient(id)` for preview/worker.

## R8 — Templates: default and seeding

**Decision**: the partial unique index `(organization_id, type, channel, language) WHERE is_default` (hand-written
SQL in the migration); setting `is_default` clears the old default in the same transaction; deactivating clears
`is_default`. Type and channel cannot change once any message references the template (409). Templates are audited
by a registry entry `message-templates` (create / update with diff).

## R9 — Seeding existing organisations

**Decision**: `communicationService.seedOrganization(orgId)` (templates by `seed_key`, automations by trigger —
insert-only) called from `createOrganization`, `provisionAllOrganizations` (boot) and `scripts/seed.ts`. Existing
organisations get the templates and automations on the next boot; `enabled_at` = that moment (no flood). A missing
automation row means *off* (safe default — test organisations created by `seedOrgBranchAdmin` send nothing unless a
test seeds them).

## R10 — Doctor scope and the message lists

**Decision**: `GET /patients/:id/messages` with scope `summary` checks "own patient" = an appointment or an encounter
with `provider_id = actor.id` (new repository query `isOwnPatient`; the clinical-exchange helper checks encounters
only); not own → 403 `message.not_own_patient`; `payment_reminder` rows get `body: null, body_withheld: true`.
`GET /messages` with scope `summary` → 403. The client's nav and route use a new `fullScope` option on `NavItem`
and `RequirePermission` (via `canFully`).

## R11 — Notifications

**Decision**: stored with translation keys (`title_key`, `body_key`, `params`) and rendered per request language
(`req.t`), so a bilingual clinic reads them in its own language. Events: appointment `created` / `rescheduled` /
`cancelled` / `updated` where `actor_id ≠ provider_id` → the provider; final failure of a manual message → its
sender (link: hub Messages tab); daily at the first tick inside the window: yesterday's failed automatic messages
count > 0 → each active user holding `message_templates:write` (`event_key = failed:<date>`, unique per user).
Count cache: `remember('notif:count:<user>', 60, …)`, cleared on create/read. The bell calls `GET
/notifications?take=10` with the alerts on the same 30 s poll. Mark-read writes are self-audited
(`entity_type: 'notification'`).

## R12 — Rate limits

**Decision**: `shared/rate-limit.ts` `hit(key, limit, windowSeconds)` = Redis `INCR` + `EXPIRE` on first hit,
returns remaining; keys `rl:msg:user:<id>:<minute>` (30/60 s) and `rl:msg:patient:<id>:<local date>` (10/day).
Checked in `send` and `resend` before the insert. No new dependency.

## R13 — WhatsApp webhook and raw body

**Decision**: the webhook router is mounted **before** `express.json()` in `app.ts` with
`express.raw({ type: 'application/json', limit: '1mb' })`, so the HMAC is computed over the exact bytes
(`crypto.timingSafeEqual`). `GET` replies the challenge through a new `textResponse(res, text)` in
`utils/response.ts`. `POST` parses after verification, walks `entry[].changes[].value.statuses[]`, and applies
`canMove` per message (ignores unknown ids and backward moves); `failed` carries `errors[0].title`. Added to the auth
test's `PUBLIC` list; responds 404 unless `WHATSAPP_PROVIDER=meta`.

## R14 — Audit

**Decision**: registry: `message-templates` (model `messageTemplate`). Self-recorded entity types added to
`ENTITY_TYPES`: `message` (manual send / resend, no body in `changes`), `communication_settings`,
`marketing_consent`, `notification`. Automatic messages, worker transitions and webhook reports are not audited —
the `messages` row is the trail (Complexity Tracking).

## R15 — Client

**Decision**: `api/{messages,message-templates,communication,consent,notifications}.ts`; components per
[contracts/ui.md](./contracts/ui.md); a `messages-changed` signal (like 013's documents signal) refreshes the
history after a send. The bell keeps alerts first in severity order and shows notifications above them when unread.

## R16 — Migration

**Decision**: one migration `<ts>_communication`: 6 enums, 5 tables (`message_templates`, `messages`,
`notifications`, `message_automations`, `marketing_consents`), organisation window columns, CHECKs (window format,
`offset_minutes ≥ 0`, `attempts ≥ 0`, channels non-empty), partial unique indexes, and the DATA STEP granting
`message_templates:write` to existing Owner and Admin system roles (pattern of `visit_intake`). The pre-existing
`messages`, `message_templates` and `notifications` tables, if any, are checked first (none exist in `schema.prisma`).
