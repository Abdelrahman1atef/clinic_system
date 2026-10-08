# Research: Patient Segmentation and Marketing Consent (024)

Decisions R1–R20, checked against the code on `master` at `39b154a` (survey 2026-10-08, branch
`024-segmentation-consent`). MVP **v1.19** (`c0646ae`), constitution 1.1.0 (unchanged — the WhatsApp webhook exception
already covers incoming replies). Code facts that shaped them:

- `segmentation:read` / `segmentation:write` exist in `server/src/config/permissions.ts` (l.108–109, Owner + Admin,
  since 003) — every organisation's system roles hold them; **no new permission row and no data step**. Campaigns use
  `requirePermissions(['segmentation','write'], ['messages','send'])` (`middleware/role.middleware.ts` l.65, all-of).
- 023 message pipeline (`modules/message/`): `message.service.ts` exports `preview`, `send`, `resend`,
  `patientMessages`, `listMessages`, `queueAutomatic`, `existingDedupKeys`, `checkRateLimits`, `presentMessage`; the
  private helpers `renderData`, `sourceOf`, `loadRelated`, `branchOf`, `languageOf` live in the same file.
  `message.queue.ts` exports `enqueueMessage(s)`, `enqueueQuietly`, `processMessage(id, now)`, `recoverQueued`,
  `startMessageWorker`, `closeMessages`; `reportFailure` notifies the sender of any message with `trigger = null` and
  `sent_by` set. `message.render.ts` `renderMessage(source, values, fillMissing?)` returns `{ subject, body, unfilled,
  params }`. `message.recipient.ts` `recipientFor(channel, patient, country)` → `{ raw, recipient, valid }`.
  `message.constants.ts` `SKIP` / `FAIL` reason keys. `message.repository.ts` `findForSending` (`SENDING_SELECT`),
  `create`, `isDuplicateKey`, `markSkipped`.
- Consent (`modules/consent/`): `getConsent`, `updateConsent(patient_id, body, actor, meta, now)` (self-audited
  `marketing_consent`, entity id = patient), `forPatient`, `forPatients(ids)` → Map, `allowsChannel(flags, channel)`,
  `DEFAULT_CONSENT`, `CHANNEL_CONSENT_FIELD`, `CONSENT_FIELDS`. No marketing method fields yet.
- Templates (`modules/message-template/`): `listTemplates`, `getTemplate`, `findDefault(org, type, channel, language)`,
  `seedDefaultTemplates(org)`; seeds in `message-template.seed.ts` (`SETS`, `seed_key` = `<type>.<channel>.<language>`,
  insert-only). Placeholders: `shared/message-placeholders.ts` `COMMON`, `ALLOWED_BY_TYPE`, `invalidPlaceholders`,
  `bodyLimit`, `SUBJECT_LIMIT`; client mirror `client/src/components/messages/placeholders.ts` + fixture
  `tests/fixtures/message-placeholders-reference.json` (identical copy under `client/src/test/fixtures/`).
- Communication settings (`modules/communication/`): `getSettings`, `updateSettings`, `windowOf`; window columns
  `message_window_start/end`; tick `communication.triggers.ts` `runTick(now)`, `insideWindow`, queue
  `communication.queue.ts` (`communication:tick` every minute). Time helpers `shared/time.ts` (`zonedDateTime`,
  `startOfDayInZone`, `addDays`, `toMinutes`, `isoDate`, `parseDate`); `Organization.timezone` (default
  `Asia/Riyadh`), `Organization.currency`.
- Webhook (`modules/webhook/`): `receive(payload, now)` walks `reportsOf(payload)` (statuses only — incoming messages
  are skipped); the repository delegates to `message.repository` (no Prisma in the module).
- Notifications: `notificationService.create(user_id, input)` / `createForUsers(ids, input)`, `NotificationInput {
  organization_id, type, title_key, body_key, params, action_url, event_key? }`, `NotificationParams` (`user`,
  `patient`, `date`, `time`, `channel`, `count`).
- Patients: `city`, `country`, `nationality` (char 2), `tags` (text[]), `referral_source` (enum), `preferred_language`,
  `registration_date` / `last_visit_date` (timestamps), `date_of_birth` (date), `status` (active / inactive /
  deceased), `phone_normalized`, `whatsapp_normalized` (E.164 with `+`). Patients are branch-scoped; the organisation is
  reached through `branches.organization_id`. Invoices store `patient_balance`; open = `OPEN_STATUSES` (`issued`,
  `partially_paid`, `overdue`) in `invoice.repository.ts` (re-exported by `invoice.service.ts`).
- Raw SQL precedent: `clinical-catalog.repository.ts` builds `Prisma.sql` fragments with `Prisma.join` / `Prisma.empty`.
  The layering test (`tests/architecture/layering.test.ts`) allows Prisma value imports only in `*.repository.ts`,
  `*.constants.ts`, `config/db.ts`, `server.ts`, `shared/sequence.ts`, `error.middleware.ts`.
- CSV: `modules/clinical-exchange/csv.ts` `toCsv(rows)` (BOM, quoting) — no formula guard, module-local.
- Audit: `audit.registry.ts` (`AUDITED_RESOURCES`, `unaudited`, `selfAudited`, `softDelete`, `ENTITY_TYPES`);
  `AuditLog.user_id` is required (a patient's own change cannot be an audit entry).
- Client: `components/ui` has `SegmentedControl`, `Chip`, `Combobox`, `Toggle`, `Checkbox`, `Table` family,
  `FilterBar`, `StatCard`, `Modal`, `Badge`, `Alert`, `EmptyState`, `Pagination`; `RequirePermission` (any-of, optional
  `fullScope`); `usePermissions().can`; blob downloads via `api.post<Blob>(…, { responseType: 'blob' })`
  (`api/exchange.ts`) and a page-local `triggerDownload` in `pages/AdminClinicalExport.tsx` (duplicated in
  `components/exchange/ExportMenu.tsx`).

## R1 — Modules and import direction

**Decision**: two new server modules with the five layer files:
`segment` (filter evaluation, preview, known values, saved segments CRUD, export — `segment.export.ts` columns) and
`campaign` (dry run, create, list, detail, recipients, cancel, `campaign.runner.ts` start / release / complete,
`campaign.queue.ts` scheduler, `segmentCampaignRoutes` for `/segments/:id/send-message[/preview]`). Pure rules in
`shared/`: `segment-filters.ts` (field catalogue, operators, validation, normalisation), `campaign-status.ts` (state
machine), `marketing.ts` (stop words `isStopReply`, opt-out line keys), `csv.ts` (moved from clinical-exchange, + formula
guard), `lock.ts` (Redis `tryLock` / `unlock`). Imports: `campaign → segment, message, message-template, consent,
notification`; `segment → consent` (eligibility flags) and `invoice` constants only; `message` imports neither (the
worker reads the campaign's status through its own repository select); `webhook → consent`.
**Alternatives**: one `marketing` module — rejected (a service mixing a query compiler, CSV, scheduling and
campaigns; the layering wants one module per resource, as 023 did).

## R2 — Filter catalogue and validation (`shared/segment-filters.ts`)

**Decision**: `SEGMENT_FIELDS: Record<Field, { kind, operators, values?, min?, max? }>` with kinds `enum` (gender,
preferred_language, referral_source), `int` (age 0–150, total_visits ≥ 0, birth_month 1–12), `money` (≥ 0, 2
decimals), `text` (city, country — trimmed, 1–100 chars), `iso2` (nationality), `uuid` (branch_id), `tag` (1–100),
`date` (`YYYY-MM-DD`; `more_than_days_ago` / `within_days` take 1–3 650), `bool`. `validateFilter(input)` →
`{ ok: true, filter }` (normalised: trimmed strings, deduplicated `in` lists, `logic` upper-case, numbers as numbers)
or `{ ok: false, errors: [{ index, key, params? }] }` with keys `segment.filter.unknown_field`,
`.operator_not_allowed`, `.invalid_value`, `.empty_list`, `.list_too_long`, `.range_order`, `.too_many_conditions`,
`.invalid_logic`. `MAX_CONDITIONS = 20`, `MAX_LIST = 50`. Mirrored in `client/src/components/segments/filters.ts`
(the builder validates before sending); both tested against `tests/fixtures/segment-filters-reference.json` (valid and
invalid filters with expected errors and normalised output), like 019/020/023 fixtures.
**Alternatives**: express-validator chains per field — rejected (nested, operator-dependent values; the client needs
the same rules for live validation).

## R3 — Evaluation: one parameterised SQL query (`segment.repository.ts`)

**Decision**: the repository compiles a validated filter into a `Prisma.sql` WHERE over `patients p JOIN branches b`
(`b.organization_id = $org AND p.status = 'active'`), each condition a fragment with bound parameters (never string
concatenation), joined by `AND` / `OR` inside one parenthesised group. Context: `{ organization_id, today (org local
YYYY-MM-DD), now_minutes, timezone }`.
- age: `date_part('year', age($today::date, p.date_of_birth))` (NULL DOB → NULL → no match); between → `>= AND <=`.
- birth_month: `extract(month from p.date_of_birth)`.
- city / country: `lower(btrim(p.city)) = lower($v)` / `= ANY($list)` (lists lower-cased in TS).
- nationality: `p.nationality = ANY(...)` (upper-case ISO).
- tags: `EXISTS (SELECT 1 FROM unnest(p.tags) t WHERE lower(btrim(t)) = lower($v))`; `not_contains` = `NOT EXISTS`.
- registration_date / last_visit_date: local day `((p.col AT TIME ZONE 'UTC') AT TIME ZONE $tz)::date`; `gt` / `lt` /
  `between`; `more_than_days_ago N` → `< $today::date - N`; `within_days N` → `>= $today::date - N`; `is_null`.
- total_visits: `(SELECT count(*) FROM encounters e WHERE e.patient_id = p.id AND e.status = 'completed')`.
- outstanding_balance: `COALESCE((SELECT sum(i.patient_balance) FROM invoices i WHERE i.patient_id = p.id AND i.status
  IN ('issued','partially_paid','overdue') AND i.patient_balance > 0), 0)` — the statuses from `OPEN_STATUSES`.
- marketing_opt_in: `COALESCE(mc.marketing_opt_in, false)` via `LEFT JOIN marketing_consents mc` (always joined).
- has_upcoming_appointment: `EXISTS (… a.status IN ('scheduled','confirmed') AND (a.date > $today OR (a.date = $today
  AND a.start_time >= $hhmm)))`.
- has_open_treatment_plan: `EXISTS (… tp.status IN ('presented','accepted','in_progress'))` (treatment plans have no
  `deleted_at` — a closed plan is `completed` / `cancelled`).
Correlated subqueries are added only for fields the filter uses. Repository functions: `countMatching(filter, ctx)`,
`findMatching(filter, ctx, { skip, take, columns })` ordered by `patient_number`, `findMatchingIds(filter, ctx, limit)`,
`findMarketingCandidates(filter, ctx)` (matched patients with `marketing_opt_in = true`: id, phone, whatsapp_number,
email, branch country, the three channel flags) and `findExportRows(filter, ctx, marketing_only, limit)`.
**Alternatives**: Prisma `where` + in-memory post-filter for computed fields — rejected (loads every patient for
balance/visit conditions; SC-001 2 s at 20 000 patients); a materialised view — rejected (§14 rule 4: not
materialised).

## R4 — Eligibility = the 023 rules, in TypeScript (SC-008)

**Decision**: one function `eligibility(candidate, channel)` in the segment service decides a patient's marketing
eligibility for a channel: `marketing_opt_in` (SQL already filters it) → the channel opt-in (`consentService.allowsChannel`
with the stored flags, defaults when no row) → `recipientFor(channel, candidate, country).valid`. Preview counts per
channel, the campaign dry run, the start and the release all call it, so the preview's number is the audience's
number for the same moment. Exclusion order (most telling first): `no_marketing_consent`, `channel_opted_out`,
`no_recipient`.
**Alternatives**: SQL approximation with `whatsapp_normalized` / `phone_normalized` — rejected (a WhatsApp number that
cannot be made canonical does not fall back to the phone in `recipientFor`; the counts would differ).

## R5 — Saved segments

**Decision**: table `saved_segments` (`SavedSegment`), soft delete `deleted_at`; partial unique index
`(organization_id, lower(name)) WHERE deleted_at IS NULL` (hand-written SQL) → `P2002` mapped to 409
`segment.name_taken`. `GET /segments/:id` evaluates, stores `patient_count` / `counted_at` (repository update, not
audited) and returns the patients page. `GET /segments/options` returns per field the known values of active patients
(distinct `lower(btrim(city))` with the most frequent spelling, countries, nationalities, unnested tags — top 200 by
count each), the referral source and gender enums, and the organisation's branches. List: `q` on name, newest first,
paged (`skip`/`take`, 25, ≤ 100), with `conditions_count`, `created_by` person ref.
Audit: registry entry `{ route: 'segments', entityType: 'segment', model: 'savedSegment', sensitiveRead: false,
softDelete: true, unaudited: ['preview'], selfAudited: ['export', 'send-message'] }` (create / update with diff / delete
with before-snapshot by the middleware).

## R6 — Export (`segment.export.ts`, `shared/csv.ts`)

**Decision**: move `toCsv` to `shared/csv.ts` with `toCsv(rows, { headers?, guardFormulas? })` — `headers` maps keys to
labels (request language, `req.t('segment.export.columns.<key>')`), `guardFormulas` prefixes `'` to a cell beginning
with `=`, `+`, `-`, `@`, `\t`, `\r` (OWASP CSV injection); `modules/clinical-exchange/csv.ts` re-exports it (no
behaviour change). Rows: `findExportRows` (≤ 50 001 fetched; > 50 000 → 422 `segment.export_too_large`), values —
dates `YYYY-MM-DD` (local), amounts 2 decimals, tags joined `; `, enums and booleans as labels of the request language.
Response through `fileResponse` (`Readable.from(buffer)`, `text/csv; charset=utf-8`, file name
`segment-<slug>-<YYYY-MM-DD>.csv`, attachment). Audit: service-recorded `export` action, entity `segment`, changes
`{ rows, marketing_only }`. The client saves the blob with a new shared `client/src/utils/download.ts` `saveBlob` (the
two page-local copies move to it).
**Alternatives**: XLSX — rejected for the server (a dependency; 021's `write-excel-file` is client-only and lazy); a
background export job — rejected (≤ 50 000 rows build in seconds).

## R7 — Campaign model and copied content

**Decision**: `campaigns` table (`Campaign`): `filters` and `content` JSONB copied at creation; `content` =
`{ ar?: ContentPart, en?: ContentPart }`, `ContentPart = { template_id, template_name, subject, body, variables,
whatsapp_template_name, custom_message }` (own text: `template_id` null, `variables` derived by
`extractPlaceholders`). Status enum `CampaignStatus`; counts columns + `excluded_counts` JSONB `{ [reason]: n }`;
`cancel_reason` enum `CampaignCancelReason` (`user`, `audience_too_large`, `no_eligible_recipients`,
`channel_unavailable`). `campaign_recipients` (`CampaignRecipient`) with enums `CampaignRecipientStatus` and
`CampaignExclusion`; unique `(campaign_id, patient_id)`, unique `message_id` where set. `messages.campaign_id`
(nullable FK, index `(campaign_id, status)`).
**Alternatives**: recipients as message rows only — rejected (excluded patients would get "skipped" rows in their
history, D8; no place for "pending"); content as columns per language — rejected (10 nullable columns for a snapshot).

## R8 — Dry run and creation (`POST /segments/:id/send-message[/preview]`)

**Decision**: one service function `planCampaign(segment, body, actor, now)` used by both: validates content (each
language: template → active, type `marketing`, channel and language match (422 `campaign.template_invalid`); own
text → body 1..limit, subject for e-mail ≤ 200; `invalidPlaceholders(text, 'marketing')` → 422
`campaign.placeholder_not_allowed`; custom message ≤ 1 000); channel available (`isChannelAvailable`, 409
`message.channel_unavailable`); `start_at` absent = now, else future ≤ 30 days (422 `campaign.start_invalid`);
evaluates the audience (R4) → `{ matched, eligible, excluded }`; renders a sample per language for the first eligible
patient of that language (else the first eligible) with the opt-out line (R11) → `{ subject, body, length, limit,
unfilled }`; refuses length over the limit (422 `campaign.body_too_long`), no eligible (422
`campaign.no_eligible_recipients`), > 10 000 (422 `campaign.audience_too_large`). Preview returns the plan; create
inserts the campaign (`scheduled`, `scheduled_at` = start), audits a `campaign` create (name, segment, channel,
languages, scheduled_at, eligible — no text), and returns it. The runner picks it up within a minute.
**Alternatives**: freezing recipients at creation — rejected (§14 rule 4: evaluated on demand; a campaign scheduled
next week must see next week's consent).

## R9 — Runner (`campaign.runner.ts`) and its queue

**Decision**: `campaign.queue.ts` — queue `queueName('campaigns')`, job scheduler `campaign:tick` (`* * * * *`) →
`runCampaignTick(now)`; `startCampaignJobs()` / `closeCampaigns()` in `server.ts` beside communication (never started
under Jest; tests call `runCampaignTick(fixedNow)` and `processMessage` directly). Per organisation with a scheduled or
sending campaign, under `shared/lock.ts` `tryLock('campaign:org:<id>', 55 000)` (skip the organisation this tick if
another runner holds it). Signature `runCampaignTick(now = new Date(), options: { rate?: number } = {})` — `rate`
defaults to `env.CAMPAIGN_RATE_PER_MINUTE` (tests pass a small rate); the caps (`MAX_RECIPIENTS`, `MAX_START_DAYS`,
`EXPORT_MAX_ROWS`) live in exported objects (`CAMPAIGN_LIMITS` in `campaign.constants.ts`, `SEGMENT_LIMITS` in
`segment.constants.ts`) read at call time, so tests lower them with `jest.replaceProperty`.
1. **Start** (rule 15): campaigns `scheduled` with `scheduled_at ≤ now`, only while the local time is inside the
   marketing window; conditional update `scheduled → sending` (the winner proceeds); evaluate the copied filters; caps →
   `cancelled` with the reason + notify; else `createMany` recipients (pending / excluded with reason, `skipDuplicates`),
   store counts, `started_at`.
2. **Release** (rule 16): inside the window, up to `CAMPAIGN_RATE_PER_MINUTE` pending recipients of the organisation's
   `sending` campaigns, oldest campaign first, each through `messageService.queueCampaignMessage` (R10); results update
   the recipient (`released` + `message_id`, or `excluded` + reason) by a conditional update `WHERE status = 'pending'`;
   ids enqueued in one `enqueueQuietly` call.
3. **Complete**: a `sending` campaign with no pending recipient → conditional `sending → completed`, `completed_at`;
   the winner notifies the creator once.
**Alternatives**: one BullMQ job per recipient at creation — rejected (cancel, consent and window changes would need
job bookkeeping; 023 R4 chose a tick for the same reasons); folding the runner into the communication tick — rejected
(communication would import campaign; a separate scheduler keeps 023's tick untouched).

## R10 — Campaign messages through the 023 pipeline (`message.service.ts` `queueCampaignMessage`)

**Decision**: a new export beside `queueAutomatic`, reusing its private helpers:
`queueCampaignMessage({ organization_id, campaign_id, patient_id, channel, content, sent_by, marketing: true }, now)`
→ loads the patient (`findPatient`), re-checks active / marketing / channel consent / recipient (→ `{ status:
'excluded', exclusion }`), picks the language part (`preferred_language`, else the other), builds `Source` (type
`marketing`, the copied subject/body/variables), renders with `renderData` (values that do not exist → empty, as
automatic messages), appends the opt-out line (R11) unless `whatsapp_template_name`, inserts `queued` with
`campaign_id`, `template_id` (the copied id, may be inactive now — a snapshot), `template_type: 'marketing'`,
`trigger: null`, `sent_by`, `dedup_key: mkt:<patient>:<local date>`, `template_params`. On `P2002`: the existing
message with that key (new `messageRepository.findByDedupKey(key)` → `{ id, campaign_id, patient_id }`) is this
campaign's for this patient → `{ status: 'queued', message_id }` (idempotent); else
`{ status: 'excluded', exclusion: 'already_contacted_today' }`. `resend` refuses a message with `campaign_id` (409
`message.campaign_not_resendable`, checked right after `message.not_resendable`) — a resend would copy the marketing
text past the consent, daily-limit, window and cancel rules (MVP §14 rule 17, §21 Segmentation #14). Not rate-limited (rule 16), not audited (R18). Returns
without enqueueing (`enqueue: false`) so the runner enqueues the batch.
Also in the message module: `presentMessage` gains `campaign: { id, name } | null` (repository selects add
`campaign: { select: { id, name } }`); `send` refuses a `marketing` template (422 `message.marketing_campaign_only`)
before any other template check; `SKIP` += `marketing_opted_out`, `campaign_cancelled`.
**Alternatives**: the campaign module rendering itself — rejected (would duplicate `renderData` / `sourceOf`; rendering
belongs to the message module).

## R11 — Opt-out line and stop words (`shared/marketing.ts`)

**Decision**: server locale keys `campaign.opt_out.whatsapp` ("Reply STOP to stop our offers." / "للإيقاف أرسل: إيقاف"),
`campaign.opt_out.sms` and `.email` ("To stop our offers, call {{phone}}." / "لإيقاف العروض اتصل على {{phone}}") with the
branch phone (empty phone → the clinic name variant `…_no_phone`). Rendered with `i18next.getFixedT(language)` (the
message's language, not the request's) from `config/i18n`; appended after a blank line; counted in the length (the
dry run reports it). `shared/marketing.ts`: `STOP_WORDS = ['stop', 'إيقاف', 'ايقاف']`, `isStopReply(text)` = the
whole text, `foldSearchText` (shared/arabic.ts: alef forms, case, diacritics) and trimmed, equals a folded stop word;
`STOP_BUTTON_PAYLOADS = ['STOP', 'Stop promotions']` matched case-insensitively.
**Alternatives**: a footer field per template — rejected (a clinic could delete it; the rule must hold for every
campaign message).

## R12 — Worker checks (`message.queue.ts`)

**Decision**: `SENDING_SELECT` adds `campaign_id` and `campaign: { select: { status: true } }`; `processMessage` after
the active check: campaign `cancelled` → `markSkipped(SKIP.campaign_cancelled)`; campaign message and
`!consent.marketing_opt_in` → `markSkipped(SKIP.marketing_opted_out)`; then the existing channel consent and
recipient checks. `reportFailure` returns early for `campaign_id !== null` (rule 17: no per-message notification).
`channels` `OutgoingMessage` gains `marketing?: boolean` (set when `campaign_id`); `http-sms.ts` uses
`env.SMS_MARKETING_SENDER ?? env.SMS_SENDER` for marketing.
**Alternatives**: a send-check registry seam — rejected (one select and two `if`s; the message module owns its rows).

## R13 — Cancel

**Decision**: `POST /campaigns/:id/cancel` (Segmentation Write + Messages Send): `canMoveCampaign(status,
'cancelled')` else 409 `campaign.not_cancellable`; conditional update `WHERE status IN ('scheduled','sending')` →
`cancelled`, `cancelled_at`, `cancelled_by`, `cancel_reason = 'user'`. Pending recipients stay pending (shown as *not
sent — cancelled*); queued messages are skipped by the worker (R12). Audited by the middleware (registry
`{ route: 'campaigns', entityType: 'campaign', model: 'campaign', sensitiveRead: false }`, POST /:id/sub = update with
before-snapshot and diff). `shared/campaign-status.ts` `CAMPAIGN_TRANSITIONS`, `canMoveCampaign` — exhaustive test.

## R14 — Notifications

**Decision**: `notificationService.notifyCampaign(user_id, organization_id, campaign, outcome)` with keys
`notification.campaign_completed.{title,body}` (params `campaign` name, `count` released, `failed` excluded) and
`notification.campaign_cancelled.{title,body}` (system cancel; params `campaign`, `reason` key), type `system`,
`action_url` `/marketing/campaigns/<id>`, `event_key` `campaign:<id>` (once). `NotificationParams` gains `campaign?:
string` and `reason?: string`; rendered with `req.t` as 023's.

## R15 — Consent method (`modules/consent`)

**Decision**: migration adds `marketing_method` (enum `MarketingConsentMethod`), `marketing_changed_at`,
`marketing_changed_by` (FK users). `updateConsent`: `marketing_method` accepted (`in_person`, `phone`, `signed_form`;
`patient_reply` refused — 422); when `marketing_opt_in` changes (or the method alone is sent while marketing is on) →
`marketing_method = body.marketing_method ?? 'in_person'`, `marketing_changed_at = now`, `marketing_changed_by =
actor`. The `Consent` response adds `marketing_method`, `marketing_changed_at`, `marketing_changed_by` (person ref). The
audit diff includes the method. New `optOutByWhatsApp(e164, now)` → patients of the installation whose
`whatsapp_normalized = e164`, or `whatsapp_number IS NULL AND phone_normalized = e164`, with marketing on → upsert
`marketing_opt_in = false`, method `patient_reply`, `marketing_changed_at = now`, `marketing_changed_by = null`,
`consent_date = now`, `updated_by = null`; returns the count. Not audited (no user — §17 rule 6).
Registration (client): `PatientForm` (create mode) shows `ConsentChoices`; `AddPatient` calls `consentApi.update` after
`patientsApi.create` when any choice differs from the defaults (one audited consent change; a failure leaves the
patient registered and shows a warning toast with a link to the Messages tab).
**Alternatives**: `consent` inside `POST /patients` — rejected (patient → consent coupling and two audit entities in one
middleware-audited create; the existing audited endpoint already does it).

## R16 — WhatsApp stop replies (`modules/webhook`)

**Decision**: `incomingOf(payload)` walks `entry[].changes[].value.messages[]` → `{ from, text }` for `type: 'text'`
(`text.body`), `type: 'button'` (`button.payload ?? button.text`) and `type: 'interactive'`
(`interactive.button_reply.id/title`); `receive` applies `isStopReply` / button payloads and calls
`consentService.optOutByWhatsApp('+' + digits(from), now)`; result `{ processed, opted_out }`. Signature check, 404 when
not `meta`, payload guard unchanged (R13 of 023).

## R17 — Settings: marketing window, rate, sender

**Decision**: `organizations.marketing_window_start/end` varchar(5) default `'09:00'` / `'21:00'` + CHECKs (format, start
< end) in the migration; `GET/PUT /communication-settings` gain `marketing_window_start` / `marketing_window_end` (same
HH:mm validator, start < end on the merged pair, self-audited diff as today). `config/env.ts`: `CAMPAIGN_RATE_PER_MINUTE`
(int 1–600, default 60, fail-fast), `SMS_MARKETING_SENDER` (optional string ≤ 20). `.env.example` documents both.

## R18 — Audit summary

| Write | Entry |
|---|---|
| segment create / update / delete | middleware, registry `segments` (diff; delete with before-snapshot) |
| export | segment service, action `export`, entity `segment`, `{ rows, marketing_only }` |
| campaign create (`POST /segments/:id/send-message`) | campaign service, `campaign` create (no text) — `send-message` is `selfAudited` |
| campaign cancel | middleware, registry `campaigns` (update diff) |
| consent change by staff (incl. method) | consent service (023), `marketing_consent` |
| marketing window | communication service (023), `communication_settings` diff |
| campaign start / release / complete / system cancel, campaign messages, stop replies | none — the campaign, its recipients, the messages and the consent row are the trail (Complexity Tracking) |

`ENTITY_TYPES` gains `campaign` (via the registry) — `segment` comes from the registry too.

## R19 — Client

**Decision**: `api/{segments,campaigns}.ts`; `components/segments/` (`filters.ts` mirror, `describe.ts` condition →
words, `presets.ts`, `ConditionRow.tsx`, `SegmentPreview.tsx`, `SegmentPatients.tsx`, `ExportSegmentButton.tsx`);
`components/campaigns/` (`campaignStatus.ts` mirror, `CampaignDialog.tsx`, `RecipientsTable.tsx`,
`CampaignStatusBadge.tsx`); pages `Segments`, `SegmentBuilder` (new + saved), `Campaigns`, `Campaign` — lazy routes
under `/marketing/*` behind `RequirePermission permission="segmentation:read"`; nav section `nav.marketing`.
`ConsentCard` gains the marketing method and history line; `components/patients/ConsentChoices.tsx` in `PatientForm`
(create only); `AdminCommunication` gains the marketing window; `MessageTemplateDialog` the `marketing` type with its
hint; `SendMessageDialog` filters out `marketing` templates; `MessageHistory` shows the campaign label and the two new
skip reasons; `PatientsList` header gets a *Segments* link (Segmentation Read). Builder preview debounced 400 ms, sent
only when the client validation passes. Kit only, no new primitive (multi-value = `Combobox` + removable `Chip`s).

## R20 — Migration

**Decision**: one migration `<ts>_segmentation` after `20261008110000_message_send_params`: `ALTER TYPE
"MessageTemplateType" ADD VALUE 'marketing'` (not used by the same migration's statements, so safe inside Prisma's
migration transaction on PostgreSQL 15); enums `CampaignStatus`, `CampaignRecipientStatus`, `CampaignExclusion`,
`CampaignCancelReason`, `MarketingConsentMethod`; tables `saved_segments`, `campaigns`, `campaign_recipients`;
`messages.campaign_id` + FK + index; `marketing_consents` method columns; organisation marketing window + CHECKs;
CHECKs `campaigns` counts ≥ 0; partial unique indexes (segment name, recipient message). No permission data step.
`schema.prisma` back-relations on Organization, User, Patient, Message. If 025 (reporting, developed in parallel) merges
a migration first, this one keeps a later timestamp (rename the folder before merging if needed).
