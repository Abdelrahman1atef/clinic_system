---
description: "Task list for 024 segmentation and marketing consent"
---

# Tasks: Patient Segmentation and Marketing Consent

**Input**: `specs/024-segmentation-consent/` — plan.md, spec.md (decisions D1–D18), research.md (R1–R20),
data-model.md, contracts/endpoints.md, contracts/ui.md, quickstart.md. MVP **v1.19** (`c0646ae`), constitution 1.1.0.

**Tests**: required (constitution IX); write each story's tests first and see them fail.

**Constraints**: one server Jest run at a time (`--runInBand`; the machine is short of memory — never run two full
suites at once, never leave dev servers running); every string in en/ar (server and client); kit components and
tokens only; every new route added to `CONTRACT` (`server/tests/architecture/auth-matrix.test.ts`) and `ROUTES`
(`server/tests/rbac/matrix.test.ts`) in the task that creates it — campaign routes as all-of
`['segmentation:write', 'messages:send']`; Prisma only in repositories (the filter SQL compiler lives in
`segment.repository.ts`); every module has the five layer files; `.withMessage()` with translation keys; tests creating
patients send `gender` and `date_of_birth`; tests never call real providers (memory driver under `isTest`). The
migration comes after `20261008110000_message_send_params` (feature 025 is developed in parallel — keep timestamps
ordered at merge, research R20).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [ ] T001 Baseline on `024-segmentation-consent`: server and client suites, lint and build green on the current code
  (record counts in the scratchpad); `server/src/config/env.ts` declares `CAMPAIGN_RATE_PER_MINUTE` ("int 1–600,
  default 60", fail-fast) and `SMS_MARKETING_SENDER` ("optional, ≤ 20 characters"); `server/.env.example` documents both
  (App. B v1.19).

## Phase 2: Foundational (blocks every story)

- [ ] T002 Migration `server/prisma/migrations/<ts>_segmentation/` via `npm run prisma:migrate -- --name segmentation` +
  hand-written SQL appended, exactly as data-model.md: `ALTER TYPE "MessageTemplateType" ADD VALUE 'marketing'` (no
  other statement of this migration uses it); enums `CampaignStatus` (scheduled, sending, completed, cancelled),
  `CampaignRecipientStatus` (pending, released, excluded), `CampaignExclusion` (no_marketing_consent,
  channel_opted_out, no_recipient, already_contacted_today, patient_inactive), `CampaignCancelReason` (user,
  audience_too_large, no_eligible_recipients, channel_unavailable), `MarketingConsentMethod` (in_person, phone,
  signed_form, patient_reply); models `SavedSegment` (`saved_segments`: name varchar(120), description varchar(500)?,
  filters jsonb, patient_count int default 0, counted_at?, created_by, updated_by?, deleted_at?), `Campaign`
  (`campaigns`: segment_id, name varchar(120), filters jsonb, channel `MessageChannel`, content jsonb, status default
  scheduled, scheduled_at, started_at?, completed_at?, cancelled_at?, cancelled_by?, cancel_reason?, matched_count /
  eligible_count int default 0, excluded_counts jsonb default '{}', created_by), `CampaignRecipient`
  (`campaign_recipients`: campaign_id, patient_id, status default pending, exclusion?, message_id?, released_at?);
  `messages.campaign_id` uuid? FK; `marketing_consents.marketing_method` / `marketing_changed_at` /
  `marketing_changed_by` (FK users); `organizations.marketing_window_start` / `marketing_window_end` varchar(5) defaults
  '09:00' / '21:00'; CHECKs: window format `^([01][0-9]|2[0-3]):[0-5][0-9]$` and start < end, counts ≥ 0,
  `(status = 'excluded') = (exclusion IS NOT NULL)` on recipients; indexes: unique `saved_segments (organization_id,
  lower(name)) WHERE deleted_at IS NULL`, `saved_segments (organization_id, deleted_at, created_at)`, `campaigns
  (organization_id, status, scheduled_at)`, `campaigns (organization_id, created_at)`, `campaigns (segment_id)`, unique
  `campaign_recipients (campaign_id, patient_id)`, `campaign_recipients (campaign_id, status)`, unique
  `campaign_recipients (message_id) WHERE message_id IS NOT NULL`, `messages (campaign_id, status)`; back-relations on
  Organization, User, Patient, Message in `server/prisma/schema.prisma`; no permission data step;
  `tests/architecture/migrations.test.ts` and `naming.test.ts` stay green.
- [ ] T003 [P] `server/src/shared/segment-filters.ts` (research R2): `SEGMENT_FIELDS` (17 fields, kinds, operators per
  the v1.19 *Supported Filter Fields* table), `MAX_CONDITIONS = 20`, `MAX_LIST = 50`, `validateFilter(input)` →
  normalised filter or `[{ index, key, params? }]` with keys `segment.filter.unknown_field` / `operator_not_allowed` /
  `invalid_value` / `empty_list` / `list_too_long` / `range_order` / `too_many_conditions` / `invalid_logic` (ranges:
  age 0–150, birth month 1–12, days 1–3 650, amounts ≥ 0 with 2 decimals, text 1–100, ISO-2 nationality, UUID branch,
  dates `YYYY-MM-DD`); fixture `server/tests/fixtures/segment-filters-reference.json` (valid, invalid and normalised
  cases) + `server/tests/segmentation/filters.test.ts`; client mirror `client/src/components/segments/filters.ts` + copy
  `client/src/test/fixtures/segment-filters-reference.json` + `client/src/test/components/segments/filters.test.ts`.
- [ ] T004 [P] `server/src/shared/campaign-status.ts`: `CAMPAIGN_TRANSITIONS` (scheduled→sending, scheduled→cancelled,
  sending→completed, sending→cancelled), `canMoveCampaign(from, to)`, `RECIPIENT_TRANSITIONS` (pending→released,
  pending→excluded); `server/tests/segmentation/campaign-status.test.ts` exhaustive over all 16 campaign pairs and 9
  recipient pairs (constitution IX); client mirror `client/src/components/campaigns/campaignStatus.ts` (`canCancel`,
  badge variants) + test.
- [ ] T005 [P] `server/src/shared/marketing.ts` (research R11): `STOP_WORDS = ['stop', 'إيقاف', 'ايقاف']`,
  `isStopReply(text)` (whole text, trimmed, `foldSearchText` from `shared/arabic.ts`), `isStopButton(payload)`
  (`STOP`, `Stop promotions`, case-insensitive), `optOutLineKey(channel, hasPhone)` →
  `campaign.opt_out.{whatsapp|sms|email}[_no_phone]`; `server/tests/segmentation/marketing.test.ts` ("stop", " STOP ",
  "إيقاف", "ايقاف" true; "cancel", "stop it", "please stop" false).
- [ ] T006 [P] `server/src/shared/csv.ts`: `toCsv(rows, { headers?, guardFormulas? })` moved from
  `server/src/modules/clinical-exchange/csv.ts` (which now re-exports it — no behaviour change for 021 exports); BOM,
  CRLF, quoting; `guardFormulas` prefixes `'` to a cell starting with `=`, `+`, `-`, `@`, tab or carriage return;
  `server/tests/segmentation/csv.test.ts`; the clinical-exchange suites stay green.
- [ ] T007 [P] `server/src/shared/lock.ts` `tryLock(key, ttlMs)` (Redis `SET key token NX PX ttl`) / `unlock(key, token)`
  (compare-and-delete) + `server/tests/segmentation/lock.test.ts` (second holder refused, expiry, foreign token cannot
  unlock).
- [ ] T008 [P] Marketing template type (FR-023): `server/src/shared/message-placeholders.ts` `ALLOWED_BY_TYPE.marketing =
  COMMON`; fixture `server/tests/fixtures/message-placeholders-reference.json` + client copy gain `marketing`; client
  `client/src/components/messages/placeholders.ts` `TEMPLATE_TYPES` + `marketing`; `server/src/modules/message-template/
  message-template.seed.ts` `SETS` + `{ type: 'marketing', channels: ['whatsapp', 'sms', 'email'], texts: MARKETING }`
  (Arabic and English bodies with `{{patient_first_name}}`, `{{custom_message}}`, `{{clinic_name}}`; e-mail subject
  `{{clinic_name}}`; `seed_key` `marketing.<channel>.<language>`, `is_default`); update
  `server/tests/communication/seed.test.ts` (six more templates, insert-only) and `templates.test.ts` (a marketing
  template with `{{invoice_amount}}` → 422 `message_template.placeholder_not_allowed`); placeholder parity tests green in
  both workspaces.
- [ ] T009 Message-module plumbing (research R10/R12): `server/src/modules/message/message.constants.ts` `SKIP` +=
  `marketing_opted_out: 'message.skip.marketing_opted_out'`, `campaign_cancelled: 'message.skip.campaign_cancelled'`;
  `message.repository.ts` message row selects add `campaign: { select: { id: true, name: true } }`, `SENDING_SELECT`
  adds `campaign_id` and `campaign: { select: { status: true } }`; `presentMessage` returns `campaign: { id, name } |
  null`; server locale keys for both skip reasons (en, ar); existing communication suites stay green.
- [ ] T010 Locale scaffolding: server `server/src/config/locales/{en,ar}/translation.json` top-level `segment` (errors,
  `export.columns.*` for the 27 columns, value labels), `campaign` (errors, `created`, `opt_out.*` lines with
  `{{phone}}` / `{{clinic}}`), `notification.campaign_completed.*` / `campaign_cancelled.*`; client
  `client/public/locales/{en,ar}/translation.json` `segments`, `campaigns`, `consent.method`, `consent.marketing_line`,
  `nav.marketing` / `nav.segments` / `nav.campaigns`, `communication.marketing_window*`, `messages.types.marketing`,
  reasons; Arabic plural forms; parity tests stay green.
- [ ] T011 Audit wiring `server/src/modules/audit/audit.registry.ts`: model union += `'savedSegment' | 'campaign'`;
  entries `{ route: 'segments', entityType: 'segment', model: 'savedSegment', sensitiveRead: false, softDelete: true,
  unaudited: ['preview'], selfAudited: ['export', 'send-message'] }` and `{ route: 'campaigns', entityType: 'campaign',
  model: 'campaign', sensitiveRead: false }`; `server/tests/communication/audit-registry.test.ts` (or a new
  `server/tests/segmentation/audit-registry.test.ts`) checks `resolveRoute` for preview (null), export (null),
  send-message (null), PUT segment (update), DELETE segment (delete with before), POST /campaigns/:id/cancel (update).
- [ ] T012 [P] `client/src/utils/download.ts` `saveBlob(blob, fileName)`; `client/src/pages/AdminClinicalExport.tsx` and
  `client/src/components/exchange/ExportMenu.tsx` use it instead of their local copies;
  `client/src/test/utils/download.test.ts`; their existing tests stay green.

**Checkpoint**: migration applied to dev and test DBs, shared rules green, suites green.

---

## Phase 3: User Story 1 — Find the patients that match (P1) 🎯 MVP

**Goal**: the filter engine, live preview and known values. **Independent test**: US1 *Independent Test*.

- [ ] T013 [P] [US1] `server/tests/segmentation/evaluate.test.ts` (service-level, fixed `now`, organisation time zone
  `Asia/Riyadh`): every field × operator against seeded patients — age at the local date (birthday today, 29 February),
  no date of birth matches no age / birth-month condition (§21 #2), city / country / tags ignoring case and surrounding
  spaces, `not_contains` matches a patient without tags, nationality, language, branch, referral source, registration /
  last visit dates (`gt`, `lt`, `between`, `more_than_days_ago`, `within_days`, `is_null` true/false — local days),
  total visits = completed encounters only, outstanding balance = Σ positive `patient_balance` of `issued` /
  `partially_paid` / `overdue` invoices (a paid or cancelled invoice ignored), upcoming appointment (scheduled /
  confirmed, later today counts, earlier today does not), open treatment plan (presented / accepted / in progress),
  marketing consent (no record = false); AND vs OR; 0 conditions = every active patient; inactive and deceased never
  match (§21 #1); another organisation's patients never match; injection-shaped values (`'; DROP TABLE patients; --`,
  `%`, `_`) are compared literally.
- [ ] T014 [P] [US1] `server/tests/segmentation/preview.test.ts`: `POST /api/v1/segments/preview` shape (`count`,
  `marketing { opted_in, whatsapp, sms, email }`, `sample` ≤ 20 by patient number with `PatientRow` fields), eligibility
  per research R4 (channel opt-in, a WhatsApp number that cannot be made canonical is not reachable on WhatsApp even with
  a valid phone, no e-mail), filter refusals as 422 with `filters.conditions[<i>]` field and `segment.filter.*` keys;
  `GET /api/v1/segments/options` (distinct cities with the most frequent spelling, countries, nationalities, unnested
  tags — top 200 each, active patients only; enums; branches of the organisation); Owner and Admin allowed,
  Receptionist / Doctor / Assistant / Accountant 403; preview not audited.
- [ ] T015 [US1] Module `server/src/modules/segment/` part 1: `segment.constants.ts` (exported object `SEGMENT_LIMITS =
  { SAMPLE_SIZE: 20, OPTIONS_LIMIT: 200, EXPORT_MAX_ROWS: 50_000 }`, read at call time so tests can lower it),
  `segment.repository.ts` (open invoice statuses = `invoice.repository.ts` `OPEN_STATUSES`, never re-listed; the
  `Prisma.sql` compiler of research R3 with every value bound — `whereOf(filter, ctx)`, `countMatching`, `findMatching`,
  `findMarketingCandidates`, `findOptions`), `segment.service.ts` (`contextOf(organization_id, now)` from
  `Organization.timezone` with `zonedDateTime`; `evaluate`, `preview`, `options`, `eligibility(candidate, channel)`
  using `consentService.allowsChannel` and `recipientFor`), `segment.validator.ts` (`filters` through `validateFilter`,
  errors mapped to field errors), controller, `segment.routes.ts` (`POST /preview`, `GET /options` behind
  `requirePermission('segmentation', 'read')`); mount `/api/v1/segments` in `server/src/app.ts`; CONTRACT + ROUTES.
- [ ] T016 [P] [US1] Client `client/src/api/segments.ts` (`preview`, `options`, types `Filter`, `Condition`,
  `PatientRow`, `Preview`); `client/src/components/segments/describe.ts` (condition → words, EN/AR),
  `presets.ts` (*Recall due*, *Owes money*, *Birthdays this month* — the month in the clinic's zone via
  `utils/date.ts` `localToday`, *Agreed to marketing*), `ConditionRow.tsx` (contracts/ui.md: field Select grouped,
  operator Select, value control by kind — SegmentedControl / Select, `Combobox` + removable `Chip`s for `in`, number
  Input with unit, date Input, `between` pair; the row's client-validation error), `SegmentPreview.tsx` (StatCards,
  sample Table with patient links, Skeleton, EmptyState); tests in `client/src/test/components/segments/` (describe EN +
  AR for every field, presets, row value controls per kind, invalid value shows the error, preview renders counts).
- [ ] T017 [US1] Client `client/src/pages/SegmentBuilder.tsx` (new mode: preset Chips, *Match all / any*
  SegmentedControl, condition list ≤ 20 with *Add condition*, debounced 400 ms preview sent only when
  `validateFilter` passes); `client/src/pages/Segments.tsx` (header + *New segment*, empty list until US2);
  `client/src/layout/navigation.ts` section `nav.marketing` with *Segments* (`/marketing/segments`,
  `segmentation:read`, icon `Filter`); lazy routes `/marketing/segments`, `/marketing/segments/new`,
  `/marketing/segments/:id` in `client/src/App.tsx` behind `RequirePermission permission="segmentation:read"`;
  `client/src/pages/PatientsList.tsx` header *Segments* Button (Segmentation Read); tests
  `client/src/test/pages/SegmentBuilder.test.tsx` (EN + AR, preset fills conditions, an invalid row sends no request,
  count shown) and navigation tests (*Marketing* hidden for receptionist and doctor). Clicks: sidebar → Segments 1.

**Checkpoint**: an owner finds matching patients with a live count.

---

## Phase 4: User Story 2 — Save and reuse segments (P1)

**Goal**: saved, organisation-wide segments, re-evaluated on demand. **Independent test**: US2 *Independent Test*.

- [ ] T018 [P] [US2] `server/tests/segmentation/segments.test.ts`: `POST /segments` (name "1–120" trimmed, description
  "≤ 500", filters validated), name unique per organisation ignoring case (409 `segment.name_taken` on `name`; a deleted
  segment's name may be reused; another organisation may use it), `GET /segments` (`q`, paging 25 / ≤ 100, newest
  first, `created_by` person ref, deleted hidden), `GET /segments/:id` evaluates now and refreshes `patient_count` /
  `counted_at`, returns the patients page and `marketing`, `PUT` (any of name / description / filters, `updated_by`),
  `DELETE` soft (`deleted_at`; then 404 `segment.not_found`), another organisation's segment 404, audit entries for
  create / update (diff) / delete (before-snapshot) by the middleware, SR reads (Owner, Admin), SW writes, others 403.
- [ ] T019 [US2] `server/src/modules/segment/` part 2: repository `create`, `update`, `softDelete`, `list`, `findById`
  (not deleted, organisation), `storeCount`; `P2002` on the name index → 409 `segment.name_taken`; service and validator
  (`name` 1–120 trimmed, `description` ≤ 500, body mass-assignment guard, `id` UUID param → 422 on every `/:id` route);
  routes `POST /`, `GET /`, `GET /:id`, `PUT /:id` (SW), `DELETE /:id` (SW) — `/preview` and `/options` stay before
  `/:id`; CONTRACT + ROUTES (the matrix context `MatrixCtx` gains `segmentId` — a segment of the fixture organisation —
  so the `/:id` routes reach their handlers; the DELETE row uses its own throw-away segment).
- [ ] T020 [P] [US2] Client `client/src/api/segments.ts` CRUD; `client/src/components/segments/SegmentPatients.tsx`
  (paged table); `client/src/pages/Segments.tsx` complete (search, conditions in words, last count + *counted <time
  ago>* via `utils/date.ts` `timeAgo`, created by, row actions *Delete* with a confirm Modal (SW)); `SegmentBuilder.tsx`
  saved mode (load by id, name / description, *Save* creates or updates, `useUnsavedChangesGuard`, read-only for SR
  without SW, server field errors via `useFieldErrors`); tests `client/src/test/pages/Segments.test.tsx` and
  `SegmentBuilder.test.tsx` (save, name taken error shown, reopen shows patients, delete confirm, read-only view).
  Clicks: New segment → preset → Save = 3 (+ typing the name).

---

## Phase 5: User Story 3 — Export a segment (P1)

**Goal**: the CSV export, audited. **Independent test**: US3 *Independent Test*.

- [ ] T021 [P] [US3] `server/tests/segmentation/export.test.ts`: `POST /segments/:id/export` → `text/csv; charset=utf-8`
  attachment `segment-<slug>-<YYYY-MM-DD>.csv`, UTF-8 BOM, CRLF, the 27 columns in contracts/endpoints.md order with
  headers in the request language (EN and AR), value labels (gender, language, referral source, yes/no) in that
  language, dates `YYYY-MM-DD`, amounts `0.00`, tags `; `-joined, rows by patient number, `marketing_only` (only
  `marketing_opt_in = true`), a first name `=1+1` written `'=1+1` (§21 #11), more than `SEGMENT_LIMITS.EXPORT_MAX_ROWS`
  (50 000 — lowered with `jest.replaceProperty` in the test) → 422 `segment.export_too_large`; audit entry
  action `export`, entity `segment`, `rows` and `marketing_only`; rows = the preview's count (SC-008); SR only.
- [ ] T022 [US3] `server/src/modules/segment/segment.export.ts` (column list, value formatting, `toCsv` with
  `guardFormulas` and translated headers via `req.t`), repository `findExportRows(filter, ctx, marketing_only, limit)`,
  service `exportSegment` (cap check on `limit + 1` rows, audit `export`), controller through `fileResponse`
  (`Readable.from(buffer)`), validator (`marketing_only` optional boolean, no other body field), route `POST
  /:id/export` (SR); CONTRACT + ROUTES.
- [ ] T023 [P] [US3] Client `client/src/api/segments.ts` `exportCsv(id, { marketing_only })` (blob) and
  `client/src/components/segments/ExportSegmentButton.tsx` (Button + Checkbox *Only patients who agreed to marketing*,
  `saveBlob`, toast with the count, error toast on 422) mounted on the saved `SegmentBuilder.tsx` header and as a
  `Segments.tsx` row action; test `client/src/test/components/segments/ExportSegmentButton.test.tsx`. Clicks: 1.

---

## Phase 6: User Story 4 — Send a campaign to a segment (P1)

**Goal**: campaigns through the 023 pipeline, only to consenting patients. **Independent test**: US4 *Independent
Test*.

- [ ] T024 [P] [US4] `server/tests/segmentation/campaign-create.test.ts`: `POST /segments/:id/send-message/preview` and
  `POST /segments/:id/send-message` — refusals in contracts/endpoints.md order (404 segment; 422 shapes incl.
  `campaign.content_required`, `campaign.part_required`, `custom_message` ≤ 1 000; 409 `message.channel_unavailable`;
  404 template; 422 `campaign.template_invalid` for an inactive / non-marketing / other-channel / other-language
  template; 422 `campaign.placeholder_not_allowed` naming `{{invoice_amount}}`; 422 `campaign.subject_required` (e-mail
  own text); 422 `campaign.start_invalid` (past, > 30 days); 422 `campaign.body_too_long` with the opt-out line counted;
  422 `campaign.no_eligible_recipients`; 422 `campaign.audience_too_large` with `CAMPAIGN_LIMITS.MAX_RECIPIENTS` lowered
  in the test);
  plan audience = the preview's marketing count for the channel (SC-008) with excluded reasons (§21 #3); samples per
  language end with the opt-out line of that language and channel (WhatsApp *STOP* line; SMS / e-mail line with the
  branch phone; `_no_phone` variant), an approved WhatsApp template without it; create stores `scheduled`,
  `scheduled_at`, copied filters and content (editing the segment or the template afterwards changes neither — §21 #8),
  audit `campaign` create without any text; Receptionist (Messages Send, no Segmentation Write) 403, Admin allowed.
- [ ] T025 [P] [US4] `server/tests/segmentation/campaign-runner.test.ts` with a fixed clock calling `runCampaignTick(now)`
  and `processMessage` (memory driver): a due campaign starts only inside the marketing window (§21 #7), recipients
  `pending` / `excluded` with reasons and stored counts; more than `CAMPAIGN_LIMITS.MAX_RECIPIENTS` eligible at start → `cancelled`
  (`audience_too_large`) + one notification to the creator (§21 #10); none eligible → `cancelled`
  (`no_eligible_recipients`); channel no longer set up → `cancelled` (`channel_unavailable`); release ≤
  `CAMPAIGN_RATE_PER_MINUTE` (overridden to 2 in the test) per organisation per tick, oldest campaign first, nothing
  outside the window, the rest at the next window opening; message fields (`campaign_id`, `template_type` marketing,
  `trigger` null, `sent_by` = creator, `dedup_key` `mkt:<patient>:<local date>`, the patient's language else the other,
  rendered values, opt-out line, `template_params`); consent withdrawn between start and release → `excluded`
  (`no_marketing_consent`, §21 #4); a patient in two campaigns the same day → the second excludes them
  (`already_contacted_today`, §21 #5); two concurrent `runCampaignTick` → exactly one message per recipient (§21 #6,
  SC-003); campaign messages leave the 023 manual rate-limit counters untouched (FR-022); no pending left →
  `completed` + exactly one *Campaign finished* notification (`event_key` `campaign:<id>`) with the totals.
- [ ] T026 [P] [US4] `server/tests/segmentation/campaign-messages.test.ts`: `processMessage` skips a queued campaign
  message whose patient withdrew marketing consent (`message.skip.marketing_opted_out`, §21 #4, SC-002) or whose
  campaign was cancelled (`message.skip.campaign_cancelled`, §21 #9); a failed campaign message notifies nobody;
  `OutgoingMessage.marketing` set and the HTTP SMS driver sends `SMS_MARKETING_SENDER` when set, `SMS_SENDER` otherwise
  (`fetch` mocked); `POST /messages/send` with a `marketing` template → 422 `message.marketing_campaign_only` (§21 #13);
  `GET /patients/:id/messages` and `GET /messages?type=marketing` rows carry `campaign { id, name }`; `POST
  /messages/:id/resend` of a failed or skipped campaign message → 409 `message.campaign_not_resendable` and no new
  message (FR-033, §21 #14).
- [ ] T027 [US4] Message module (research R10/R12): `server/src/modules/message/message.service.ts`
  `queueCampaignMessage(input, now)` (re-checks active → `patient_inactive`, marketing → `no_marketing_consent`, channel
  → `channel_opted_out`, recipient → `no_recipient`; language part; `Source` type `marketing`; `renderData` with missing
  values as empty text; opt-out line via `i18next.getFixedT(language)` and `shared/marketing.ts` `optOutLineKey`, unless
  `whatsapp_template_name`; insert queued with the data-model fields; `P2002` on `dedup_key` → idempotent when the
  existing message — new `message.repository.ts` `findByDedupKey(key)` → `{ id, campaign_id, patient_id }` — is this
  campaign's for this patient, else `already_contacted_today`; no enqueue, no rate limit, no audit); `send` refuses a
  `marketing` template (422 `message.marketing_campaign_only`) right after loading it; `resend` refuses a message with
  `campaign_id` (409 `message.campaign_not_resendable`, right after `message.not_resendable`; server locale key en + ar);
  `message.queue.ts` `processMessage` campaign checks after the active check and `reportFailure` early return for
  `campaign_id`; `server/src/shared/channels/types.ts` `OutgoingMessage.marketing?: boolean` and `http-sms.ts` sender
  choice.
- [ ] T028 [US4] Module `server/src/modules/campaign/` part 1: constants (`CAMPAIGN_LIMITS` object below,
  exclusion order), repository (campaign create / find, recipients
  `createMany({ skipDuplicates: true })`, conditional status moves `WHERE status = <from>`), service `planCampaign`
  (research R8: content validation, `templateService.getTemplate`, `invalidPlaceholders(text, 'marketing')`, channel
  availability, start rule, audience through `segmentService` evaluation + `eligibility`, samples rendered through
  `messageService` preview-style rendering of the copied part for the sample patient with the opt-out line) and
  `createCampaign` (copies, audit `campaign` create), validator (`CampaignInput` shapes), controller,
  `segmentCampaignRoutes` (`POST /` and `POST /preview` under `/api/v1/segments/:id/send-message`, mounted before the
  segment router in `server/src/app.ts`, behind `requirePermissions(['segmentation','write'], ['messages','send'])`);
  CONTRACT + ROUTES (all-of; an allowed role may get 422 `campaign.no_eligible_recipients` from the matrix fixture — the
  replay only asserts "not 401/403"). Limits in one exported `CAMPAIGN_LIMITS` object (`MAX_RECIPIENTS: 10_000`,
  `MAX_START_DAYS: 30`, `CUSTOM_MESSAGE_MAX: 1_000`) read at call time so tests lower them with `jest.replaceProperty`.
- [ ] T029 [US4] `server/src/modules/campaign/campaign.runner.ts` `runCampaignTick(now = new Date(), { rate =
  env.CAMPAIGN_RATE_PER_MINUTE } = {})` (research R9 — tests pass a small `rate`: per organisation
  under `tryLock('campaign:org:<id>', 55_000)`; start inside `marketing_window_start` … `marketing_window_end` of the
  organisation's time zone; caps and channel check → system cancel; release up to `env.CAMPAIGN_RATE_PER_MINUTE` through
  `messageService.queueCampaignMessage`, recipient conditional updates, `excluded_counts` kept current, one
  `enqueueQuietly` batch; complete) + `campaign.queue.ts` (`campaignsQueue()`, scheduler `campaign:tick` `* * * * *`,
  `startCampaignJobs()`, `closeCampaigns()`) started / closed in `server/src/server.ts` and closed in
  `server/tests/setup/db.ts` `disconnectDb` if opened; `server/src/modules/notification/notification.service.ts`
  `notifyCampaign(user_id, organization_id, campaign, outcome)` (keys `notification.campaign_completed.*` /
  `campaign_cancelled.*`, type `system`, link `/marketing/campaigns/<id>`, `event_key` `campaign:<id>`;
  `NotificationParams` + `campaign`, `reason`); `server/scripts/campaign-tick.ts --at <ISO>` (one tick at a given
  time, `npx tsx`).
- [ ] T030 [US4] Marketing window (FR-025): `server/src/modules/communication/` repository window select + save,
  validator (`marketing_window_start` / `marketing_window_end` HH:mm), service (start < end on the merged pair → 422
  `communication.marketing_window_order`, diff in the self-audited `communication_settings` entry); extend
  `server/tests/communication/settings.test.ts`; client `client/src/api/communication.ts` types and
  `client/src/pages/AdminCommunication.tsx` *Marketing window* inputs (hint: Saudi promotional hours, Ramadan) +
  `client/src/test/pages/AdminCommunication.test.tsx`.
- [ ] T031 [P] [US4] Client `client/src/api/campaigns.ts` (`preview`, `create`); `client/src/components/campaigns/
  CampaignDialog.tsx` per contracts/ui.md (name pre-filled; channel SegmentedControl with *Not set up*; Arabic / English
  parts with the default marketing template pre-selected, *Own text*, subject for e-mail, custom message; *Now* /
  *Later* with datetime ≤ 30 days; debounced dry run → audience line + excluded reason Badges + per-language samples,
  length / limit, unfilled warning; WhatsApp own-text Alert; primary **Send to N patients** / **Schedule for N patients**
  disabled at 0, invalid or loading; success → toast + navigate to `/marketing/campaigns/<id>`); mounted as *Send
  campaign* on the saved `SegmentBuilder.tsx` and a `Segments.tsx` row action, shown only with `segmentation:write`
  and `messages:send`; test `client/src/test/components/campaigns/CampaignDialog.test.tsx` (EN + AR, defaults
  pre-selected, channel without provider disabled, button names the count, disabled at 0, refusal shown, success
  navigates). Clicks: Send campaign → Send to N = 2 (+ typing, SC-004).
- [ ] T032 [P] [US4] Client 023 pieces: `client/src/components/messages/SendMessageDialog.tsx` lists no `marketing`
  template; `MessageTemplateDialog.tsx` type *Marketing* with its hints; `MessageHistory.tsx` + `channels.ts` type label,
  *Campaign: <name>* Chip (link with Segmentation Read), the two new skip reasons, no *Resend* on a campaign message
  (`channels.ts` `isResendable` requires `campaign` null — FR-033); `client/src/pages/Messages.tsx` type filter
  *Marketing*; tests in `client/src/test/components/messages/` and `client/src/test/pages/Messages.test.tsx`.

**Checkpoint**: a campaign reaches only consenting patients, one a day, inside the window.

---

## Phase 7: User Story 5 — Follow and stop a campaign (P2)

**Goal**: campaign list, detail, recipients, cancel. **Independent test**: US5 *Independent Test*.

- [ ] T033 [P] [US5] `server/tests/segmentation/campaign-tracking.test.ts`: `GET /campaigns` (status filter, paging,
  newest first, SR only), `GET /campaigns/:id` (counts; `messages` by status equal the released recipients' messages
  grouped — FR-020), `GET /campaigns/:id/recipients` (status filter, message state, paging); `POST /campaigns/:id/cancel`
  — scheduled and sending → `cancelled` with `cancelled_by`, `cancel_reason` user; completed / cancelled → 409
  `campaign.not_cancellable`; a body → 422 `validation.no_body`; after cancel the runner releases nothing more and queued
  messages are skipped (§21 #9); audit update with diff (registry); Receptionist 403; another organisation 404
  `campaign.not_found`.
- [ ] T034 [US5] `server/src/modules/campaign/` part 2: repository list / detail counts (`groupBy` message status by
  `campaign_id`) / recipients page; service `listCampaigns`, `getCampaign`, `listRecipients`, `cancelCampaign`
  (`canMoveCampaign`, conditional update); validator (`status` enums, `skip` / `take`, `id` UUID, empty body on cancel);
  routes `GET /api/v1/campaigns`, `GET /:id`, `GET /:id/recipients` (SR), `POST /:id/cancel` (SW+MS); mount in
  `server/src/app.ts`; CONTRACT + ROUTES (`MatrixCtx` gains `campaignId` — a scheduled campaign of the fixture; after
  the first allowed role cancels it the others get 409, which the replay counts as allowed).
- [ ] T035 [P] [US5] Client `client/src/api/campaigns.ts` list / get / recipients / cancel;
  `client/src/components/campaigns/{CampaignStatusBadge,RecipientsTable}.tsx`; `client/src/pages/Campaigns.tsx` and
  `client/src/pages/Campaign.tsx` per contracts/ui.md (StatsGrid, copied texts, conditions in words, *Cancel campaign*
  with a confirm Modal naming how many are not yet sent, polling every 15 s while `sending`); nav *Campaigns*
  (`/marketing/campaigns`, `segmentation:read`, icon `Megaphone`); lazy routes `/marketing/campaigns` and
  `/marketing/campaigns/:id` behind `RequirePermission permission="segmentation:read"`; tests
  `client/src/test/pages/{Campaigns,Campaign}.test.tsx` (EN + AR, cancel hidden without SW+MS and for completed, counts,
  recipients filter). The *Campaign finished* notification link lands on the page (1 click).

---

## Phase 8: User Story 6 — Record marketing consent properly (P2)

**Goal**: consent method and history; consent at registration. **Independent test**: US6 *Independent Test*.

- [ ] T036 [P] [US6] `server/tests/segmentation/consent-method.test.ts`: `PUT /patients/:id/consent` with
  `marketing_opt_in: true` and no method → `marketing_method` `in_person`, `marketing_changed_at`, `marketing_changed_by`
  = the caller; `phone` / `signed_form` stored; the method alone (marketing already on) updates method and time;
  withdrawal stores its method; `patient_reply` → 422; a channel-only change leaves the marketing fields untouched;
  `GET` returns the three fields (`marketing_changed_by` person ref); the audit diff includes the method; the 023
  `server/tests/communication/consent.test.ts` stays green.
- [ ] T037 [US6] `server/src/modules/consent/` (research R15): validator `marketing_method` ∈ in_person / phone /
  signed_form; repository selects and upsert data; service `updateConsent` marketing fields and `present` /
  `snapshotOf` with them; `client/src/api/consent.ts` types.
- [ ] T038 [P] [US6] Client `client/src/components/messages/ConsentCard.tsx` (method SegmentedControl when marketing is
  on, saved with the toggle; the marketing line *Agreed in person on … — …* / *Withdrawn by phone on …*);
  `client/src/components/patients/ConsentChoices.tsx` in `client/src/components/patients/PatientForm.tsx` (create mode
  only, values in `PatientFormExtras.consent`); `client/src/pages/AddPatient.tsx` calls `consentApi.update` after
  `patientsApi.create` when any choice differs from `DEFAULT_CONSENT` (failure → warning toast with a link to the
  patient's Messages tab, the patient stays registered; *Register and book* path too); tests
  `client/src/test/components/messages/ConsentCard.test.tsx`, `client/src/test/components/patients/ConsentChoices.test.tsx`,
  `client/src/test/pages/AddPatient.test.tsx` (defaults send no consent request; marketing ticked sends one with
  `in_person`; EN + AR). Clicks: registration +1 (the toggle).

---

## Phase 9: User Story 7 — Patients stop marketing themselves (P3)

**Goal**: WhatsApp stop replies honoured; opt-out line present. **Independent test**: US7 *Independent Test*.

- [ ] T039 [P] [US7] `server/tests/segmentation/stop-replies.test.ts`: signed `POST /webhooks/whatsapp` payloads with
  `messages[]` — text "STOP", " stop ", "إيقاف", "ايقاف", a `button` payload *Stop promotions*, an `interactive`
  button reply → `marketing_opt_in` false, `marketing_method` `patient_reply`, `marketing_changed_at` set,
  `marketing_changed_by` null, for every patient whose `whatsapp_normalized` is the number, or whose WhatsApp number is
  empty and `phone_normalized` matches (§21 #12); "cancel my appointment" and "stop it" change nothing; status reports
  in the same payload still applied; response `{ processed, opted_out }`; unsigned / wrong signature 401 and nothing
  changes; no audit entry; a queued campaign message of that patient is then skipped at sending (SC-007).
- [ ] T040 [US7] `server/src/modules/webhook/webhook.service.ts` `incomingOf(payload)` (text, button, interactive) and
  `receive` calling `consentService.optOutByWhatsApp('+' + digits, now)`; `server/src/modules/consent/` service
  `optOutByWhatsApp` + repository `findPatientsByWhatsApp(e164)` / upsert (other flags kept, `consent_date` now,
  `updated_by` null).
- [ ] T041 [P] [US7] Client `ConsentCard.tsx` line *Stopped by WhatsApp reply on …* for `patient_reply`; test in
  `client/src/test/components/messages/ConsentCard.test.tsx`.

---

## Phase 10: Polish & cross-cutting

- [ ] T042 §21 Segmentation coverage: `server/tests/segmentation/README.md` maps cases #1–#14 to the named tests; add
  `server/tests/segmentation/consistency.test.ts` — for one filter at one moment the preview's count, the export's rows
  and a campaign's `matched_count` are equal (SC-008); `server/tests/segmentation/performance.test.ts` (skipped unless
  `PERF=1`: seeds 20 000 patients, asserts preview ≤ 2 s and an export of 10 000 rows ≤ 10 s — SC-001, SC-005; the
  result recorded in `docs/status-report.md`); `server/tests/segmentation/reminders-during-campaign.test.ts` (SC-006:
  with a 5 000-recipient campaign `sending`, one `runCampaignTick` releases at most `rate` messages, and the 023
  `runTick` of the same minute still creates the due 24-hour reminder; the send queue's limiter is shared, so at most
  `rate` campaign jobs a minute stand ahead of it).
- [ ] T043 Full server suite (`npm test -- --runInBand`), lint, build; full client suite, lint, build — one run at a
  time; fix everything; then run the performance test once (`PERF=1 npx jest tests/segmentation/performance.test.ts
  --runInBand`) and record the timings for SC-001 / SC-005.
- [ ] T044 Quickstart walk in the browser (Chrome extension in Brave) EN and AR per quickstart.md with the log drivers
  (`vite preview` build per the dev-servers note; stop the servers afterwards); count the clicks of each entry point
  (contracts/ui.md); fix what the walk finds; screenshots of the builder, the campaign dialog and the campaign page in
  the scratchpad.
- [ ] T045 Docs: `phases.md` (tick *Marketing consent management* and *Patient segmentation engine* with the 024 note),
  `docs/status-report.md` (024 section: built, verified, owner to test — real WhatsApp approved MARKETING template,
  promotional SMS sender, Ramadan window), `CLAUDE.md` project structure (segment / campaign modules, shared files,
  client components and pages), `specs/README.md` 024 row ✅; reconcile with 025 if it merged first (MVP version
  entries, migration order); commit, merge `--no-ff` into `master`, push both `master` and `024-segmentation-consent`.

---

## Dependencies & execution order

- Phase 1 → Phase 2 → Phase 3 (US1) → Phase 4 (US2) → Phase 5 (US3) → Phase 6 (US4) → Phase 7 (US5) → Phase 8 (US6) →
  Phase 9 (US7) → Phase 10.
- US2 needs US1's engine; US3 and US4 need saved segments (US2); US5 needs campaigns (US4); US6 is independent of
  US1–US5 (consent module only) and may run in parallel with them after Phase 2; US7 needs US6's consent fields (T037).
- Within a phase, tests ([P]) are written first and fail; then the server module; then the client.

## Parallel opportunities

- Phase 2: T003–T008 and T012 are independent files ([P]); T002 first; T009–T011 after T002.
- In each story the server test files and the client task are [P] with each other; server module tasks of one module
  are sequential (shared files).
- US6 (T036–T038) can be taken by a second agent while US1–US5 proceed (different modules and components); server
  suites never run concurrently.

## Implementation strategy

MVP = Phases 1–5 (find, save, export — the §22 *Segmentation* criterion). Then campaigns (6), tracking (7), consent
method (8), stop replies (9), polish (10). Each phase ends with its suites green and a commit.
