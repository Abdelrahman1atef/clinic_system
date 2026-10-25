# C6 — Messaging, consent, channels, webhooks (production-readiness audit)

Repository `D:\Programing\Projects\clinic_system`, HEAD `75bdd10`, branch `042-production-readiness-audit`, 2026-10-25.
Method: read-only code and test reading. **No test, build or provider call was run.** Paths below are relative to
`server/` unless they start with `docs/`, `admin/`, `deploy/` or `specs/`. Line numbers are at HEAD.

---

## (a) Message lifecycle walkthrough

### 1. Creation (three entry points)

| Path | Code | What is checked at creation |
|---|---|---|
| Manual send `POST /api/v1/messages/send` (Messages Send) | `src/modules/message/message.routes.ts:21` → `message.service.ts:337-381` | template/body present (:338); compose (:241-253: patient of org, template not marketing/inactive/other channel :230-237, related record belongs to patient :82-102); patient active (:343); channel available for org (:344, `channel.driver.ts:87` → `channel.service.ts:175-179`); channel consent (:345); recipient present+valid (:346-347); no unfilled placeholder (:348); e-mail subject (:351); length (:356); monthly allowance (:357, :388-393); rate limits 30/min/user, 10/day/patient (:359, :296-301, constants `message.constants.ts:17-24`). Row stored `queued` with the rendered text (:361-376), enqueued (:377), audited without text (:378, :396-417). |
| Resend `POST /messages/:id/resend` | `message.service.ts:465-512` | only failed/skipped (:468); never a campaign message (:471); same checks as send against the **current** recipient and consent (:474-488). |
| Automatic (scheduler) | `communication.triggers.ts:357-378` (`runTick`, every minute, `communication.queue.ts:15,33`) → `deliver` :210-246 → `message.service.ts:630-710` (`queueAutomaticIn`) | organisation status ∈ trialing/active/past_due (`communication.repository.ts:62-63`, `shared/tenant-status.ts:18`); org local time inside send window (`communication.triggers.ts:87-88,249`); plan feature (:258-265); any channel available (:266-268); candidate rules per trigger (:104-184); dedup key pre-check (:214-217) + unique partial index `messages_dedup_key_key` (schema comment `prisma/schema.prisma:2586-2588`, `message.repository.ts:104-105`); per channel in the automation's order: available (:652), channel consent (:654), valid recipient (:658), active default template in patient language (:663), monthly allowance (:669-673) → `queued` row (:677-687) or one `skipped` row with the most telling reason (:694-709). |
| Campaign | `campaign.runner.ts:165-185` (per org, Redis lock :169-182) → start inside marketing window (:150-155, :67-93, eligibility `segment.service.ts:133-139`) → release ≤ `CAMPAIGN_RATE_PER_MINUTE` (:99-137) → `message.service.ts:848-890` (`queueCampaignMessageIn`) | patient active (:851), **marketing consent** (:853), channel consent (:854), recipient (:855-856), allowance (:860-861 → campaign `held`), opt-out line appended unless approved WhatsApp template (:772-797, `shared/marketing.ts:31-32`), daily key `mkt:<patient>:<local date>` (:812, :864) — one marketing message per patient per local day, enforced by the unique index (:884-889). |

### 2. Queue and worker

- `enqueueMessages` (`message.queue.ts:68-80`): BullMQ job per message, `jobId` = message id (idempotent), 4 attempts,
  exponential backoff 60 s (`message.constants.ts:27-29`), fair-share priority from the org's in-flight count
  (`message.fairness.ts:16-29`). `enqueueQuietly` swallows Redis errors (:83-89); recovery re-enqueues rows still queued
  after 5 min — at boot (:225-247) **and every minute** from `runTick` (`communication.triggers.ts:359-363`).
- Worker: concurrency 5, global limiter 20 calls/s (`message.constants.ts:30-32`, `message.queue.ts:228`).
- `processMessage` (`message.queue.ts:149-208`), re-reading the row each attempt:
  1. not queued → noop (:158);
  2. organisation cannot run jobs (suspended/cancelled/deleted/missing) → `skipped organization_suspended` (:161-163);
  3. patient not active → `skipped` (:164-166);
  4. campaign cancelled → `skipped` (:169-171);
  5. campaign message and marketing consent now off → `skipped marketing_opted_out` (:172-175);
  6. channel consent now off → `skipped opted_out` (:176-178);
  7. unusable recipient → `failed` at once (:179-181);
  8. `claimAttempt` (conditional increment while queued, `message.repository.ts:223-227`);
  9. driver resolved **at send time** `driverForOrganization` (:188, `channel.driver.ts:55-68`) and `send()`;
  10. success → `sent` + provider id (:198); temporary error with attempts left → error kept, rethrown (:201-204);
      permanent or last attempt → `failed`, `UnrecoverableError` (:205-206); manual-message failures notify the sender,
      never automatic or campaign ones (:110-123).
- Not re-checked at send time: message age / expiry, send window, marketing window, related appointment status
  (see C6-03).

### 3. Sender resolution (`channel.service.ts:161-172`, `channel.driver.ts:55-85`)

- no setting row → legacy platform identity; `platform_default` → env identity if configured, else unavailable;
  `connected` → the org's own credentials, opened with AAD `organization:<id>:<channel>:credentials`
  (:94, :106-114); any other status (`not_connected`, `disabled`, `error`) → refusal driver
  (`PermanentChannelError message.fail.channel_not_connected`, `channel.driver.ts:14-22`). No silent fallback to another
  identity; another clinic's identity is unreachable because the box is bound to the org id (a copied box fails to open,
  test `tests/channels/resolution.test.ts:77`).
- Own drivers: Meta Graph `/{phone_number_id}/messages` with the clinic token (`channel.driver.ts:76-78`), SMS gateway
  through the SSRF-safe client (`guard: true`, :79-81), SMTP with the clinic's host/user and `from = sender ?? user`
  (:83-84). Credential failures (Meta 190/10/200-299, HTTP 401/403, SMTP 535/EAUTH) mark the channel `error`
  (:29-49).
- Self-service sign-ups and console-created clinics start `not_connected` (A11a-2, `channel.service.ts:38-40`,
  `platform-tenant.service.ts:462` passes the operator as `updated_by`); only untouched legacy rows are promoted to
  `platform_default` at boot (`channel.repository.ts:24-30`).

### 4. Delivery reports and inbound (`webhook.service.ts:265-297`)

- `POST /api/v1/webhooks/whatsapp` (platform app; **only when `WHATSAPP_PROVIDER=meta`**, `webhook.routes.ts:15-16`,
  `webhook.service.ts:36-38`): HMAC-SHA256 over the raw body (router mounted before `express.json`, `app.ts:104-111`),
  constant-time compare (`webhook.validator.ts:124-135`), secret = `META_APP_SECRET` or `WHATSAPP_APP_SECRET` (:144-149).
- `POST /api/v1/webhooks/whatsapp/:endpointToken` (manually connected number): token selects the setting, HMAC against that
  setting's `app_secret` (:155-168); disabled channels still accepted (A11a-4, :159-161).
- Per-address limit 3000/min, fail-open (AUD-23, `app.ts:109`, `config/env.ts:195`).
- Each `entry.changes[]` is routed by `metadata.phone_number_id` (`webhook.service.ts:245-254, 268-274`,
  `channel.service.ts:60-70`); reports move messages forward only through `canMove` (`shared/message-status.ts:11-21`)
  with a compare-and-set (`message.repository.ts:317-322`); stop replies (`shared/marketing.ts:11-24`) switch
  marketing off for every patient of that org on that number (`consent.service.ts:144-154`,
  `consent.repository.ts:44-66`); on the shared platform number the stop goes to the single org that last sent a
  WhatsApp message to that phone (`webhook.service.ts:289-292`, `message.repository.ts:297-311`).

### 5. Notifications and summaries

- Manual-message failure → bell notification to the sender (`notification.listeners.ts` `onMessageFailure`, params =
  patient name + channel).
- Daily summary of failed automatic messages to Message-Templates-Write holders of each branch, once per day via a Redis mark
  and `event_key` (`communication.triggers.ts:307-349`).
- Campaign creator: one cancelled / completed notice (`campaign.runner.ts:62,145`); per-message campaign failures never
  notify (A9-1).

---

## (b) Findings

### C6-01 — Manually connected WhatsApp numbers cannot receive STOP replies or delivery reports (webhook URL never disclosed; app secret optional)
- **Severity** P1 / HIGH. **Class** CONFIRMED BUG.
- **Impact**: For a clinic number connected by hand in the console (the documented pilot path — `docs/operations/go-live-checklist.md:97-98`
  "Until Embedded Signup is approved, support connects each clinic's number by hand"; spec §25 P20), Meta must post webhooks to
  `/api/v1/webhooks/whatsapp/<endpoint_token>`. The token is generated server-side (`channel.service.ts:265`) but **never returned**:
  `presentSetting` omits `endpoint_token` (`channel.service.ts:119-132`), the console has no field for it
  (`admin/src/components/TenantChannels.tsx`, `ChannelCredentialsDialog.tsx` — grep finds no endpoint/webhook URL), and no doc
  explains how to obtain it. In addition `app_secret` is optional on save (`channel.service.ts:222`) although the console hint says
  it is needed (`admin/public/locales/en/*.json:459`); without it every post is refused 401 (`webhook.validator.ts:158-162`,
  `signatureMatches` returns false for a missing secret :131). Posting to the shared address with the clinic's own app secret is
  refused too (`webhook.validator.ts:147`; test `tests/webhooks/signature-routing.test.ts:72-76`).
- **Failure scenario**: patient replies "STOP" to a campaign from a manually connected clinic number → Meta cannot be configured to
  deliver it (or delivers to a 401) → `marketing_opt_in` stays true → the patient keeps receiving campaigns on WhatsApp, SMS and
  e-mail (marketing consent is global — `message.service.ts:853`). Delivery/read/failed reports are also lost: messages stay `sent`.
- **Endpoint/job**: `PUT /api/v1/platform/tenants/:id/channels/whatsapp`, `POST /api/v1/webhooks/whatsapp/:endpointToken`.
- **Requirement**: §14 rule 20 (STOP switches marketing off), §25 P20, P23.
- **Existing test**: signature-routing tests insert the token directly into the DB (`tests/webhooks/signature-routing.test.ts:55`);
  no test that the operator can learn the URL or that `app_secret` is required.
- **Confidence**: high for the code facts; medium for how often the manual path uses the clinic's own Meta app/BSP (if a manual
  number sits under the platform's own app, the shared route works).
- **Minimal fix**: return `webhook_url` (and the verify token) in the save/list answer to `channels:write` holders and show it on the
  Channels tab with a copy button; require `app_secret` for `provider=meta` manual saves (or refuse `verify` without it); show
  "no webhook received since connected" on the console health page.
- **Regression test**: `tests/channels/settings.test.ts` — the save answer carries `webhook_url` ending in the token; a save without
  `app_secret` → 400/422; e2e: a signed STOP to that URL opts out.
- **Owner**: engineering. **Blocks production**: yes for any clinic connected manually that sends WhatsApp marketing (pilot path).

### C6-02 — The platform webhook is switched off unless the platform runs its own shared number, though Embedded Signup numbers depend on it
- **Severity** P2 / MEDIUM. **Class** CONFIRMED BUG + DOC MISMATCH.
- **Impact**: `GET/POST /webhooks/whatsapp` answer 404 unless `WHATSAPP_PROVIDER=meta` (`webhook.routes.ts:15-16`,
  `webhook.service.ts:36-38`), and the handshake uses `WHATSAPP_VERIFY_TOKEN` (:63-66). Embedded Signup is offered whenever
  `META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID` are set (`channel.service.ts:342-345`) and its numbers'
  webhooks arrive at this shared route signed with `META_APP_SECRET` (`webhook.validator.ts:141-148`). `WHATSAPP_PROVIDER=meta`
  in turn requires a platform number (`config/env.ts:338-340`: `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, …) and switches
  untouched legacy clinics onto the shared identity (`channel.service.ts:42-44`). The production example ships
  `WHATSAPP_PROVIDER=none` (`deploy/env.production.example:57`); the spec says `META_APP_SECRET` "verifies webhooks of numbers
  connected through Embedded Signup" (`docs/mvp-specification-v1.md:6324`) with no mention of the dependency.
- **Failure scenario**: operator follows the go-live checklist ("each production clinic has its own number",
  `go-live-checklist.md:101`), leaves `WHATSAPP_PROVIDER=none`, sets META_* → clinics connect via Embedded Signup and can send
  (`channel.driver.ts:66-67`), but every STOP and delivery report gets 404 (Meta retries, then drops) → marketing after STOP. If
  the callback was configured while `meta` was on and the provider is later switched to `none`, the loss is silent.
- **Requirement**: §25 P20, P23; §14 rule 20. **Existing test**: none with `WHATSAPP_PROVIDER≠meta` (all webhook tests set
  `meta`: `tests/webhooks/signature-routing.test.ts:59`, `tenant-routing.test.ts:94`).
- **Confidence**: high. **Minimal fix**: enable the shared route when `WHATSAPP_PROVIDER==='meta' || embeddedSignupConfig()`;
  add a `META_WEBHOOK_VERIFY_TOKEN`. **Regression test**: `WHATSAPP_PROVIDER=none` + META_* → a META-signed STOP for an
  Embedded-Signup number opts out. **Owner**: engineering. **Blocks production**: yes once Embedded Signup is used without a shared number.

### C6-03 — Queued messages never expire: stale reminders and night-time marketing after an outage or backlog
- **Severity** P2. **Class** CONFIRMED BUG.
- **Impact**: `findStaleQueued` re-enqueues every `queued` row older than 5 min with no upper bound (`message.repository.ts:250-251`),
  every minute (`communication.triggers.ts:360`, `message.queue.ts:211-220`) and at boot (:245). The worker re-checks tenant,
  patient, campaign cancel and consent (`message.queue.ts:161-181`) but **not** the message's age, the send window, the marketing
  window (`campaign.runner.ts:150` checks it only at release) or the related appointment's status (the tick's "a cancel stops it"
  rule `communication.triggers.ts:114-119` applies only at creation).
- **Failure scenario**: Redis/worker down from 20:50 to 08:30 (Redis is a hard runtime dependency) → at recovery, a 2-hour reminder
  for a 22:00 appointment, a 24-hour reminder for an appointment cancelled overnight and campaign messages released at 20:55 all go
  out; with retries (1+2+4 min) a campaign message can also pass the window's end.
- **Requirement**: §13 rule 15–16 (send window, "dropped once its own sending period has ended"), §14 rule 16/21 (marketing window),
  §21 #5. **Existing test**: `tests/communication/worker.test.ts:207` covers recovery, not expiry. **Confidence**: high.
- **Minimal fix**: store `expires_at` (reminders: start − `until`; confirmation: start − 15 min; campaign: today's marketing-window
  end; manual: e.g. +24 h) and skip `message.skip.expired` in the worker; re-check `scheduled/confirmed` for appointment-related
  automatic messages. **Regression test**: worker processes a queued r2 message after the appointment start → `skipped`; a campaign
  message outside the window → `skipped`. **Owner**: engineering. **Blocks production**: no (pilot-acceptable with monitoring).

### C6-04 — Production accepts the `log` driver: messages show "sent" but never leave
- **Severity** P2. **Class** CONFIRMED BUG (missing guard).
- `*_PROVIDER=log` is a valid value (`config/env.ts:64-66`) and `assertProductionSecretsAreSafe` (`config/env.ts:368-414`) has no
  channel rule; `driverFor` returns the log driver (`shared/channels/index.ts:51`), which reports success with
  `provider_message_id: log-<id>` (`shared/channels/log.ts:14-20`), so the row becomes `sent` (`message.queue.ts:198`). Applies to
  legacy / `platform_default` clinics. The demo walk recommends `log` (`docs/walks/final-walk.md:66`).
- **Scenario**: a staging `.env` copied to production → patients get no reminders, the message log shows them sent, the failed
  summary stays empty. **Test**: none. **Fix**: refuse `log` when `APP_ENV=production` (keep `none`). **Owner**: engineering.
  **Blocks**: no (configuration), cheap to close.

### C6-05 — WhatsApp automations go out as free text unless every template carries an approved Meta template name
- **Severity** P2. **Class** PROVIDER QUESTION + MISSING VERIFICATION.
- A WhatsApp message is sent as `type: text` whenever its template has no `whatsapp_template_name`
  (`shared/channels/meta-whatsapp.ts:28-45`, `message.queue.ts:136-142,195`); the seeded templates have no such field
  (`message-template.seed.ts:13-21`) and manual free text never has one. Meta's Cloud API refuses business-initiated free-form
  messages outside the 24-hour customer-service window (re-engagement error; a 4xx → `PermanentChannelError`,
  `meta-whatsapp.ts:69-72`), so confirmations/reminders/payment/follow-up messages fail permanently and are **not** retried on the
  next channel (the channel is chosen at queue time, `message.service.ts:651-691`); Owners learn of it the next morning
  (`communication.triggers.ts:329-349`). Parameters are the local body's placeholder values in their order
  (`template_params`, `message.service.ts:686`) and must match the approved template's `{{1}}…{{n}}`; the language code is `ar`/`en`
  (`meta-whatsapp.ts:37`) and must match the approved template's locale.
- **Test**: driver payload shape only, mocked fetch (`tests/communication/channels.test.ts:42-76`); no real provider test.
  **Fix**: when a clinic's WhatsApp resolves to Meta, warn/refuse on the settings page for enabled automations whose default
  WhatsApp template lacks an approved name; optionally fall back to the next channel on Meta's template/window errors.
  **Owner**: owner + provider (templates must be approved per WABA). **Blocks production**: yes for WhatsApp automations until templates are approved and named.

### C6-06 — A clinic's own webhook address can act on other clinics when its entry names the shared number
- **Severity** P2. **Class** CONFIRMED BUG (narrow precondition).
- `receive(payload, now, onlyOrganizationId)` only checks that the clinic is **among** the owners (`webhook.service.ts:270`), then
  applies reports and stops for **all** `owner.organizationIds` (:276-294). For the shared platform number the owners are every
  `platform_default` clinic (`channel.service.ts:65-69`). A setting switched to `platform_default` keeps its `endpoint_token` and
  sealed `app_secret` (`setPlatformDefault`, `channel.service.ts:334-336`, changes status only); `findByEndpointToken` and
  `verifyTenantSignature` ignore status (`channel.repository.ts:58`, `webhook.validator.ts:155-164`).
- **Scenario**: clinic A (controls its Meta app secret) was connected manually, later switched to platform default → it signs a
  payload naming the platform number and posts it to its own address → `status: read/failed` applied to clinic B's messages with a
  known wamid, and a forged STOP opts out the patient of whichever platform-default clinic messaged that phone last.
- **Test**: `tests/webhooks/signature-routing.test.ts:109` covers another clinic's **own** number only. **Fix**: when
  `onlyOrganizationId` is set, process `[onlyOrganizationId]` only and skip shared entries; clear `endpoint_token` when the
  connection is no longer manual. **Owner**: engineering. **Blocks**: no (needs a malicious clinic and a manual→platform-default history).

### C6-07 — Shared-number STOP attribution (audit roadmap J) still open
- **Severity** P2. **Class** CONFIRMED (OPEN) + PROVIDER/LEGAL QUESTION.
- Only clinics currently on `platform_default` are candidates (`channel.service.ts:65-69`, `channel.repository.ts:42-45`), only the
  most recent sender wins (`message.repository.ts:297-311`, `webhook.service.ts:289-292`), and `messages[].context.id` (the wamid
  replied to) is ignored (`webhook.service.ts:194-207`).
- **Scenario**: patient registered at clinics A and B, both on the shared number; A's campaign, then B's reminder; patient replies
  STOP → B opted out, A keeps sending marketing; or A has since moved to its own number → STOP for A's campaign is dropped.
- **Test**: `tests/webhooks/tenant-routing.test.ts:154` pins the "last messaged" rule. **Fix**: attribute by `context.id` →
  message → org first; else every org that sent marketing to that phone on the shared number in the last N days (roadmap J
  wording, `docs/audits/2026-10-19-project-audit.md:307-308`). **Legal**: whether one WhatsApp sender may message on behalf of
  several clinics under WhatsApp Business policy. **Owner**: engineering + legal. **Blocks**: pilot-only (checklist keeps
  `platform_default` to pilots, `go-live-checklist.md:101`).

### C6-08 — STOP recognition is exact-match only
- **Severity** P2. **Class** ENHANCEMENT (spec-conformant) + PROVIDER/LEGAL QUESTION.
- Whole text must fold to `stop` / `إيقاف` / `ايقاف` (`shared/marketing.ts:11-16`); folding does not strip punctuation or emoji
  (`shared/arabic.ts:20-27`); tests pin that `STOP.`, `unsubscribe`, `إيقاف العروض` do **not** stop
  (`tests/segmentation/marketing.test.ts:15`). The approved-template opt-out button is recognised only by the labels `STOP` /
  `Stop promotions` (`marketing.ts:19-24`) — an Arabic template whose opt-out button text is Arabic (clinic-defined) is missed.
- **Fix**: strip trailing punctuation/emoji, add common variants (unsubscribe, توقف, إلغاء الاشتراك, إيقاف العروض), match
  the template's configured opt-out payload. **Owner**: owner/legal (wording) + engineering. **Blocks**: no; recommended before campaigns.

### C6-09 — Platform-default e-mail has no Reply-To
- **Severity** P3. **Class** ENHANCEMENT. `channel.driver.ts:59-63` builds the platform SMTP driver with the clinic name only; mailer
  sends `from: { name: <clinic>, address: EMAIL_FROM }` with no `replyTo` (`shared/mailer.ts:78-83`). Patient replies (possibly
  clinical) land in the platform's no-reply mailbox. Fix: Reply-To = branch/organisation e-mail. Owner: engineering. Blocks: no.

### C6-10 — SMTP does not require TLS
- **Severity** P3. **Class** ENHANCEMENT. Transports set `secure` only for port 465 and never `requireTLS`
  (`shared/mailer.ts:48-53,73`; verifier `channel.service.ts:293-298`); on 587 a server without STARTTLS (or a stripping
  middlebox) receives the SMTP password and patient e-mail in clear. Fix: `requireTLS: true` unless 465. Blocks: no.

### C6-11 — Clinic-own SMS gateway sends campaigns under the normal sender
- **Severity** P3. **Class** PROVIDER/LEGAL QUESTION. Tenant SMS driver gets no `marketingSender` (`channel.driver.ts:79-81`
  vs `http-sms.ts:16-25`), so promotional SMS from a clinic's own gateway use its transactional sender ID; KSA rules normally
  require a registered promotional ("-AD") sender. Fix: a `marketing_sender` on the SMS setting. Owner: owner/provider.

### C6-12 — "Sent at most once" is not true; duplicates on slow providers or DB errors
- **Severity** P3. **Class** DOC MISMATCH. `message.queue.ts:29` claims at-most-once. A provider that accepts but answers after
  10 s (`shared/channels/post-json.ts:5,38`) → Temporary → retry → second WhatsApp/SMS; a DB error in `markSent` after acceptance
  is inside the same `try` and classed temporary (`message.queue.ts:100-104,186-204`) → resend. Meta has no idempotency key.
  Fix: move `markSent` out of the provider `try`; on timeout for WhatsApp record "unknown" instead of retrying. Blocks: no.

### C6-13 — Campaign runner ignores the segmentation entitlement
- **Severity** P3. **Class** CONFIRMED BUG. No entitlement check in `campaign.runner.ts:149-185` (the communication tick checks
  features, `communication.triggers.ts:258-265`); §25 P33: a tool module not entitled is "refused entirely". A downgraded plan keeps
  releasing scheduled/sending campaigns. Fix: check `core.segmentation` before start/release. Blocks: no.

### C6-14 — Monthly message allowance is check-then-insert
- **Severity** P3. **Class** CONFIRMED (minor). `limit.service.ts:289-305` counts then the caller inserts
  (`message.service.ts:357,669,860`) without a lock; §25 P36 asks for an atomic check. Concurrent sends overshoot by a few. Blocks: no.

### C6-15 — Graph ids: validator longer than the columns; uniqueness race
- **Severity** P3. **Class** CONFIRMED BUG. Validators allow 100 chars (`channel.validator.ts:18-19,34-35`) for columns of
  `VarChar(40)` (`prisma/schema.prisma:3010-3011`) → 500; `phoneNumberIdTakenBy` then save (`channel.service.ts:254,364`) races
  the unique index → 500 instead of 409; ids only length-checked before being put in Graph paths (`channel.service.ts:373-378`;
  host fixed, `channel.graph.ts:10,30`). Fix: `^\d{1,40}$`, map P2002 to 409.

### C6-16 — No SMS/e-mail delivery receipts, bounces or inbound SMS opt-out
- **Severity** P3. **Class** ENHANCEMENT. Only WhatsApp has reports (`webhook.routes.ts`); SMS/e-mail stay `sent`; SMS opt-out is
  "call the branch" (`marketing.ts:26-32`). Hard bounces are never fed back to the patient file.

### C6-17 — Free-text manual messages are outside marketing consent
- **Severity** P3. **Class** PROVIDER/LEGAL QUESTION. A `general` free-text send only checks channel consent
  (`message.service.ts:129-146,337-381`); marketing templates are refused (:233) but promotional free text is not detectable.
  Rate-limited (10/day/patient). Needs a policy statement / staff guidance.

### C6-18 — Provider prerequisites are not on the go-live checklist or owner list
- **Severity** P2. **Class** DOC MISMATCH / MISSING VERIFICATION. `go-live-checklist.md:97-101` mentions only the Meta Tech
  Provider lead time; nothing about approved WhatsApp templates and their names/parameter order/language codes (C6-05), webhook
  configuration per connection mode (C6-01/02), SMS sender-ID registration (transactional and promotional), SPF/DKIM/DMARC for
  `EMAIL_FROM` and clinic domains, or a real-number end-to-end STOP test; `docs/todo-later.md` has only "Messages cap with a real
  channel" (:90). Owner: owner. Blocks: yes (go-live gate).

### C6-19 — Spec P23 wording vs code
- **Severity** P3. **Class** DOC MISMATCH. P23 says entries are routed "by account id and phone number id" and "unknown numbers are
  refused"; code routes by `phone_number_id` only and answers 200 while skipping and noting the entry
  (`webhook.service.ts:268-274`). Behaviour is safe; align the spec.

### C6-20 — Same-day reschedule does not refresh the 24-hour reminder
- **Severity** P3. **Class** CONFIRMED (minor). Reminder keys are per patient and date (`communication.constants.ts:99-100`,
  `communication.triggers.ts:129`); a reschedule to another time on the same day after the 24 h reminder gets no new 24 h reminder
  (the confirmation of the new appointment, on by default, carries the new time — `communication.constants.ts:23`). No reminder
  says "cancelled". Accept or document.

---

## (c) Driver / sandbox inventory

| Driver | File | Chosen by | Used for | Production behaviour | Tested |
|---|---|---|---|---|---|
| `meta` (WhatsApp Cloud API) | `src/shared/channels/meta-whatsapp.ts:54-74` | `WHATSAPP_PROVIDER=meta` (platform; requires `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `env.ts:338-340`); clinic own `connected` row (`channel.driver.ts:76-78`) | real send, Graph `META_GRAPH_VERSION` default v21.0 | real | mocked `fetch` (`tests/communication/channels.test.ts:41-139`); never a real call |
| `http` (generic JSON SMS gateway) | `src/shared/channels/http-sms.ts:32-47` | `SMS_PROVIDER=http` (+ `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER`, `SMS_MARKETING_SENDER`); clinic own (SSRF guard) | `{to,message,sender,reference}` + bearer | real — no vendor adapter; any concrete KSA gateway needs its format confirmed | mocked `fetch` (`channels.test.ts:141-161`) |
| `smtp` | `src/shared/channels/smtp-email.ts:26-41` → `src/shared/mailer.ts:65-89` | `EMAIL_PROVIDER=smtp` (+ `SMTP_HOST` required, `env.ts:342`); clinic own SMTP | patient e-mail; platform From = `EMAIL_FROM` with clinic display name | real; no `requireTLS` (C6-10) | memory outbox (`channels.test.ts:163-187`) |
| `log` | `src/shared/channels/log.ts:14-21` | `*_PROVIDER=log` | dev/demo; logs id, channel, length only | **allowed in production**, marks `sent` (C6-04) | `channels.test.ts:189-205`, `tests/observability/dev-output.test.ts` |
| `memory` | `src/shared/channels/memory.ts:27-39` | `NODE_ENV=test` (always, for platform and own drivers: `index.ts:50`, `channel.driver.ts:75`) | tests; `failNext` scripting, `sentIdentity` | n/a | everywhere |
| `none` | `src/shared/channels/index.ts:35-41`, refusal `channel.driver.ts:16-22` | `*_PROVIDER=none` (default) / channel not connected | refuses permanently (`channel_unavailable` / `channel_not_connected`) | safe default (`deploy/env.production.example:57,63,70`) | `channels.test.ts:237` |
| Meta Graph (onboarding) | `src/modules/channel/channel.graph.ts:26-44` | `META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID` | code exchange, subscribe, register, read number | real; fixed host, SSRF-safe client | scripted transport (`tests/channels/embedded-signup.test.ts:54-94`) |

No test exercises a real provider; no sandbox credential is used anywhere. Owner walks with a real Meta test app are listed as
still needed (`docs/status-report.md:991`, `:253`).

---

## (d) Consent enforcement matrix

| Point of check | Marketing (campaign) | Transactional (automatic / manual) | Evidence |
|---|---|---|---|
| Template choice | marketing templates only via campaigns | manual send refuses marketing templates | `message.service.ts:233` |
| Manual send / resend | n/a (campaign messages not resendable) | channel consent, patient active, channel available | `message.service.ts:343-345, 471-476` |
| Automation creation | n/a | channel consent per channel in order; skipped row with reason | `message.service.ts:651-673, 694-709` |
| Campaign start | marketing consent + channel consent + recipient | n/a | `campaign.runner.ts:79-84`, `segment.service.ts:133-139` |
| Campaign release | re-checked: active, marketing, channel, recipient; one/day key | n/a | `message.service.ts:851-856, 864` |
| **Send time (worker)** | campaign cancelled, marketing consent, channel consent, tenant status, patient active | channel consent, tenant status, patient active | `message.queue.ts:161-178` |
| Send time — window / age | **not checked** (C6-03) | **not checked** (C6-03) | `message.queue.ts:156-208` |
| Marketing window | at start/release only | n/a (send window at creation only) | `campaign.runner.ts:150`; `communication.triggers.ts:249` |
| STOP (WhatsApp) | marketing off for all org patients on that number, method `patient_reply` | channel consents unchanged (by spec) | `consent.service.ts:144-154`, `consent.repository.ts:58-66` |
| STOP race with staff edit | fixed — only named flags written | — | `consent.repository.ts:83-85`; `tests/communication/consent-race.test.ts:26` |
| Staff consent change | recorded with method/time/user, audited | same | `consent.service.ts:92-135` |
| Tenant suspended/cancelled | queued skipped + campaigns cancelled at the move; worker re-checks | same | `platform-tenant.service.ts:302-304`; `message.queue.ts:161-163` |
| Tenant deleted | jobs never reach it; missing org reads as deleted | same | `shared/jobs.ts:10-15`; `message.queue.ts:161` |
| Plan allowance | refused at 100 % (held) | confirmations/reminders own channel always, platform 110 %, others 100 % | `limit.service.ts:278-305` |

---

## (e) Historical adjudication (`docs/audits/2026-10-19-project-audit.md`)

| Item | Claim | Fix (file:line) | Test (file:line) | Verdict |
|---|---|---|---|---|
| A11a-2 | self-service clinics promoted to shared identity at boot | `src/modules/channel/channel.service.ts:38-40`, `channel.repository.ts:33-34` | `tests/channels/promote.test.ts:36` | FIXED (code read; test not run) |
| A11a-3 | revoked token / SMTP password never marked `error` | `src/modules/channel/channel.driver.ts:29-49,67` | `tests/channels/credential-failure.test.ts:22,31` | FIXED |
| A11a-4 | STOP 404 on a disabled channel | `src/modules/webhook/webhook.validator.ts:159-163` | `tests/webhooks/signature-routing.test.ts:99` | FIXED for manual numbers — but see C6-01 (URL unknowable / secret optional) and C6-02 |
| A11a-4 (J) | shared-number attribution | — | `tests/webhooks/tenant-routing.test.ts:154` pins current rule | **OPEN** (C6-07) |
| A11a-5 | rotation skipped staff TOTP and saved cards | `src/cli/rewrap-secrets.ts:31-41,62-67` (all four `seal()` users covered: channel, platform admin, identity TOTP, card) | `tests/cli/rewrap-secrets.test.ts:47,64,86`; `tests/shared/secret-box.test.ts:83` | FIXED |
| A9-1 | campaign failures notified per message | `src/modules/message/message.queue.ts:110-111`; `src/modules/webhook/webhook.service.ts:167-168`; select `message.repository.ts:276-277` | `tests/communication/webhook.test.ts:166` | FIXED |
| AUD-23 | webhooks unlimited | `src/app.ts:109` (per-address 3000/min, fail-open), `config/env.ts:195-197` | `tests/billing-webhook/limits.test.ts:35-41` (asserts 429 on `/webhooks/whatsapp`) | FIXED |
| P3 consent race | staff change overwrote STOP | `src/modules/consent/consent.repository.ts:83-85` | `tests/communication/consent-race.test.ts:26` | FIXED |
| todo-later sender numbers / Meta approval | — | only `docs/operations/go-live-checklist.md:97-101`; `docs/todo-later.md:90` | — | **OPEN** owner items, incomplete (C6-18) |

---

## (f) Checks table

| Check | Result | Evidence |
|---|---|---|
| Secret box: AES-256-GCM envelope, random data key, wrapped by master key with `wrap:<kid>` AAD | PASS | `shared/secret-box.ts:24-26,76-93` |
| Box bound to organisation + channel (AAD) | PASS | `channel.service.ts:94,103,109` |
| Master key from file only; required in production; boot refuses unknown stored kids | PASS | `secret-box.ts:35-62`; `config/env.ts:392-393`; `server.ts:100` |
| Dev fallback key refused in production | PASS | `secret-box.ts:53` |
| Rotation CLI covers every sealed secret | PASS | `cli/rewrap-secrets.ts:31-41`; grep of `seal(` users |
| Credentials write-only; answers carry hint only | PASS | `channel.service.ts:119-132, 348-354` |
| Credential writes: platform owner only + step-up; audited without secrets | PASS | `channel.routes.ts:19-22`; `config/platform-permissions.ts:62-66`; `channel.controller.ts:29` |
| Secrets not logged (Graph URL query, provider errors) | PASS (code) | `shared/log/outbound.ts:18-34`; `shared/log/error-fields.ts:1-60`; `config/logger.ts:32-33,93` |
| Message never sent under another clinic's identity | PASS | `channel.driver.ts:51-68`; `tests/channels/resolution.test.ts:90` |
| No silent fallback to platform identity | PASS | `channel.service.ts:161-172`; `channel.driver.ts:58` |
| Self-service clinics start not connected | PASS | A11a-2 |
| Webhook HMAC over raw body, constant-time | PASS | `webhook.validator.ts:124-135`; `app.ts:104-111` |
| Verify token constant-time | PASS | `webhook.service.ts:49-54` |
| Webhook replay protection (timestamp/nonce) | NOT PRESENT (P3 note) — state machine makes reports idempotent; a replayed STOP after re-consent would re-opt-out (fail-safe) | `webhook.service.ts:149-161` |
| Webhook rate limit | PASS | AUD-23 |
| Inbound routed to the owning organisation | PASS for own numbers; FAIL for tenant endpoint + shared owner (C6-06) | `webhook.service.ts:265-297` |
| Manual-number webhook reachable | **FAIL** (C6-01) | `channel.service.ts:119-132,222` |
| Embedded Signup webhook reachable without shared number | **FAIL** (C6-02) | `webhook.routes.ts:15-16` |
| Shared-number STOP attribution | **FAIL / OPEN** (C6-07) | `message.repository.ts:297-311` |
| STOP words incl. Arabic | PASS (exact) / weak (C6-08) | `shared/marketing.ts:11-24` |
| Consent re-checked at send time | PASS | `message.queue.ts:172-178` |
| Campaign cancel honoured at send time | PASS | `message.queue.ts:169-171` |
| One marketing message per patient per day | PASS | `message.service.ts:812,864`; unique index |
| Send window in org time zone | PASS (creation) | `communication.triggers.ts:87-88,281-282`; `shared/time.ts:60-86` (operating countries: no intra-day DST transitions) |
| Late-booked appointments | PASS per spec (no late 24 h reminder; confirmation instead) | `communication.triggers.ts:127,104-111` |
| Cancelled appointment not reminded | PASS at creation; NOT at send (C6-03) | `communication.repository.ts:84-86` |
| Expiry of queued messages | **FAIL** (C6-03) | `message.repository.ts:250-251` |
| Dedup keys unique | PASS | `communication.constants.ts:99-100`; `message.repository.ts:104-105` |
| Retries 4, exponential 1/2/4 min | PASS | `message.constants.ts:27-29`; `message.queue.ts:46-51` |
| Status machine forward-only | PASS | `shared/message-status.ts:11-21`; `message.repository.ts:317-322` |
| Manual failure alert; daily failed summary | PASS | `message.queue.ts:110-129`; `communication.triggers.ts:307-349` |
| Suspended / cancelled / deleted tenant sends nothing | PASS | see matrix |
| Production refuses `log` driver | **FAIL** (C6-04) | `config/env.ts:368-414` |
| WhatsApp templates approved and named | NOT VERIFIED / provider (C6-05) | `message-template.seed.ts:13-21` |
| Body content: no clinical placeholders | PASS (12 placeholders: names, date/time, doctor, clinic, branch, phone, amounts, follow-up date, custom) | `shared/message-placeholders.ts:14-27` |
| Message logs carry no PHI | PASS (code) | `shared/channels/log.ts:18`; `message.queue.ts:238`; `config/logger.ts` redaction |
| Message content retention | NOT DEFINED — rows never deleted ("part of the patient's file", `communication.triggers.ts:386-388`); removed only with tenant deletion; legal question | — |
| Notification content | PASS — keys + patient name/channel to clinic staff only; read ones deleted after 90 days | `notification.listeners.ts`; `communication.triggers.ts:389-396` |
| Monthly allowance per tenant | PASS (non-atomic, C6-14) | `limit.service.ts:278-305`; `limit.repository.ts:64-65` |
| Fair-share queue | PASS | `message.fairness.ts`; `tests/channels/fairness.test.ts` |
| Per-user / per-patient manual rate limits | PASS | `message.service.ts:296-301` |
| Vendor rate limit | PASS (global 20/s; Meta 130429/131048/131056 temporary) | `message.constants.ts:32`; `meta-whatsapp.ts:16` |
| SMS/e-mail receipts and bounces | NOT PRESENT (C6-16) | — |
| Real provider exercised by any test | NO | `index.ts:50`, `channel.driver.ts:75` |

---

## (g) Provider onboarding prerequisites (owner / provider / legal)

1. **Meta**: Business verification of the operator; Tech Provider app review for Embedded Signup (`go-live-checklist.md:97`);
   `META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID`; webhook callback + verify token configured on the platform
   app (today requires `WHATSAPP_PROVIDER=meta`, C6-02); for manually connected numbers, each clinic app's callback URL and app
   secret (C6-01).
2. **Per clinic WhatsApp**: display name approved; number registered (Embedded Signup does it with a random PIN,
   `channel.service.ts:375-377`); **approved message templates** for confirmation, 24 h/2 h reminder, payment reminder,
   follow-up (utility) and marketing (marketing category, with the opt-out button), in `ar` and `en` locale codes, with
   `{{1}}…{{n}}` in the same order as the placeholders of the clinic's local template; the name entered on each template
   (`whatsapp_template_name`).
3. **Shared platform number** (pilot only): legal confirmation that sending for several clinics from one WABA is acceptable
   (C6-07); display name.
4. **SMS (KSA)**: registered sender IDs per clinic (transactional) and a promotional "-AD" sender for campaigns
   (`SMS_MARKETING_SENDER`; none for clinic-own gateways, C6-11); a gateway whose API matches the generic
   `{to,message,sender,reference}` JSON + bearer contract (`http-sms.ts:28-36`) or a vendor adapter.
5. **E-mail**: SPF, DKIM, DMARC for the `EMAIL_FROM` domain and each clinic SMTP domain; TLS on the SMTP relay (C6-10); a
   monitored Reply-To (C6-09).
6. **Legal**: PDPL basis for marketing consent records (method/time/user stored), STOP wording and accepted variants (C6-08),
   message-content retention, quiet hours for marketing (marketing window default), free-text promotional use (C6-17).
7. **Go-live walk**: a real-phone end-to-end: reminder delivered/read, campaign → STOP (text and button) → marketing off in the app,
   on each connection mode in use.

---

## (h) Test files to execute (main agent)

- `server/tests/channels/` — `credential-failure`, `embedded-signup`, `fairness`, `promote`, `resolution`, `settings` (.test.ts)
- `server/tests/webhooks/signature-routing.test.ts`, `server/tests/webhooks/tenant-routing.test.ts`
- `server/tests/communication/` — `worker`, `webhook`, `consent`, `consent-race`, `send`, `channels`, `rate-limit`,
  `appointment-triggers`, `billing-followup-triggers`, `appointment-events`, `notifications`, `status`, `list-resend`, `history`,
  `settings`, `templates`, `placeholders`, `seed`, `text-response`, `audit-registry`, `locales` (.test.ts)
- `server/tests/segmentation/` — `marketing`, `stop-replies`, `campaign-messages`, `campaign-runner`, `campaign-status`,
  `reminders-during-campaign`, `consent-method`, `lock` (.test.ts)
- `server/tests/limits/messages.test.ts`, `server/tests/usage/usage.test.ts`
- `server/tests/tenant-status/jobs.test.ts`, `server/tests/platform/lifecycle.test.ts`
- `server/tests/cli/rewrap-secrets.test.ts`, `server/tests/shared/secret-box.test.ts`
- `server/tests/billing-webhook/limits.test.ts` (AUD-23)
- `server/tests/observability/dev-output.test.ts`, `server/tests/observability/patient-guard.test.ts`
- `admin/src/test/TenantChannels.test.tsx` (console Channels tab)

Suggested new tests (none exist): platform webhook with `WHATSAPP_PROVIDER=none` + META_* (C6-02); operator sees the manual
webhook URL / save refused without `app_secret` (C6-01); worker skips an expired reminder / out-of-window campaign message (C6-03);
production env refuses `log` (C6-04); tenant endpoint cannot touch platform-default clinics (C6-06).
