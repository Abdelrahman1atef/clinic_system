# API Contract: Communication Center (023)

Base `/api/v1`, JSON envelope `{ status, message, data | error }` (constitution V). Lists return
`{ items, total, skip, take }` with `skip` / `take` (1–100, default 25) query parameters, as the invoice and audit
lists. Every route needs a JWT except the two webhook routes. Errors are translation keys (`req.t`).
Grants per MVP v1.18 §20 (*Message Templates Write* is new).

## Templates

| Method & path | Grant | Body / query | Response |
|---|---|---|---|
| `GET /message-templates` | `messages:send` **or** `message_templates:write` | `type`, `channel`, `language`, `active` (`true` default for Send-only callers; Write holders may pass `all`) | `{ items: Template[] }` |
| `GET /message-templates/:id` | same | — | `Template` |
| `POST /message-templates` | `message_templates:write` | `{ name, type, channel, language, subject?, body, whatsapp_template_name?, is_default?, is_active? }` | 201 `Template` |
| `PUT /message-templates/:id` | `message_templates:write` | any of the POST fields (type and channel immutable once messages use it — 409 `message_template.in_use`) | `Template` |

`Template` = `{ id, name, type, channel, language, subject, body, variables, whatsapp_template_name, is_default,
is_active, created_at, updated_at }`.

Validation (422 field errors): `name` 1–120; `type`/`channel` enum; `language` ∈ ar/en; `subject` required for email,
≤ 200; `body` 1..limit (sms 1 000, whatsapp 4 096, email 10 000); every `{{x}}` known and allowed for the type
(`message_template.placeholder_unknown` / `message_template.placeholder_not_allowed`, param `placeholder`);
`whatsapp_template_name` only for whatsapp, `^[a-z0-9_]{1,120}$`; `is_default` requires `is_active`.

## Communication settings

| Method & path | Grant | Body | Response |
|---|---|---|---|
| `GET /communication-settings` | `message_templates:write` | — | `Settings` |
| `PUT /communication-settings` | `message_templates:write` | `{ window_start?, window_end?, automations?: [{ trigger, is_enabled?, channels?, offset_minutes? }] }` | `Settings` |

`Settings` = `{ window_start, window_end, automations: [{ trigger, is_enabled, channels, offset_minutes, enabled_at,
template_status: { [channel]: { ar: boolean, en: boolean } } }], channels: { whatsapp: 'meta'|'log'|'none', sms:
'http'|'log'|'none', email: 'smtp'|'log'|'none' } }` — `template_status` tells the page which default templates are
missing.

Validation: HH:mm, start < end; `channels` 1–3 distinct enum values; `offset_minutes` per trigger range (data-model);
reminder offsets not editable (`communication.offset_fixed`). Switching `is_enabled` false → true sets `enabled_at`.

## Messages

| Method & path | Grant | Body / query | Response |
|---|---|---|---|
| `POST /messages/preview` | `messages:send` | `{ patient_id, channel, template_id?, body?, subject?, custom_message?, related?: { type, id } }` | `{ recipient, recipient_valid, consent: { whatsapp, sms, email }, subject, body, unfilled: string[], length, limit }` |
| `POST /messages/send` | `messages:send` | as preview (a template **or** a body is required) | 201 `Message` (status `queued`) |
| `POST /messages/:id/resend` | `messages:send` | — (only `failed` / `skipped`) | 201 `Message` |
| `GET /messages` | `messages:read` (full scope) | `date_from`, `date_to`, `status`, `channel`, `type`, `automatic` (true/false), `patient_id`, `skip`, `take` | `{ items: MessageRow[], total, skip, take }` — caller's branch |
| `GET /patients/:id/messages` | `messages:read` (doctor summary: own patients, payment text withheld) | `skip`, `take` | `{ items: MessageRow[], total, skip, take }` |

`Message` / `MessageRow` = `{ id, patient: { id, name, name_ar, patient_number }, channel, recipient, subject (null when
withheld), body (null when withheld), body_withheld, status, template: { id, name } | null, template_type, trigger,
automatic (= trigger set), sent_by: { id, name, name_ar } | null, attempts, error_message, related: { type, id } | null,
resend_of_id, sent_at, delivered_at, read_at, failed_at, created_at }`.

Preview (as built, Phase 4): besides the fields above it returns `channel`, `language` (the template's, or the
patient's for free text), `template_type`, `template: { id, name, type, language } | null`, `patient_active`, and
`channels: { whatsapp|sms|email: { recipient, recipient_valid, consent, available } }` (every channel at once, for the
dialog's channel selector; `available` = a provider is set up). Template and body are both optional on a preview
(neither → empty body); the preview refuses only 404 (patient, template, related record) and 422 (template inactive /
on another channel, shapes). `related: { type: appointment|invoice|encounter, id }`; without one, appointment
placeholders use the patient's next scheduled/confirmed appointment and `follow_up_date` the next follow-up.
`custom_message` blank = no value (`{{custom_message}}` unfilled).

Send refusals (checked in this order): 422 shapes; 422 `message.template_or_body_required`; 404 patient / template
(`message_template.not_found`) / related record (`message.related_not_found`); 422 `message.template_inactive`,
`message.template_channel_mismatch`; 409 `message.patient_inactive`; 409 `message.channel_unavailable` (param channel —
no provider on the server); 409 `message.opted_out` (param channel); 422 `message.recipient_missing`,
`message.recipient_invalid` (param channel), `message.placeholder_unfilled` (param placeholders, e.g. `{{doctor_name}},
{{appointment_date}}`), `message.subject_required` (e-mail), `message.body_too_long` (param limit); 429
`message.rate_limited_user` / `message.rate_limited_patient` (counted only for a send that passed every other check).
Success: 201, message `message.queued`. Resend refusals: 409 `message.not_resendable`.

`GET /messages` (as built, Phase 5): every query parameter is optional and an empty value is no filter. `date_from` /
`date_to` are `YYYY-MM-DD` local days of the organisation's time zone, both inclusive (`created_at` from the start of
`date_from` to the end of `date_to`); `date_to` before `date_from` → 422 `validation.date_order` on `date_to`. `status`
∈ queued/sent/delivered/read/failed/skipped, `channel` ∈ whatsapp/sms/email, `type` = the template type
(appointment_reminder, appointment_confirmation, follow_up, payment_reminder, general, report), `automatic` = `true`
(trigger set) / `false` (manual), `patient_id` UUID, `skip` ≥ 0, `take` 1–100 (default 25) — anything else 422 field
errors. Rows are the caller's branch only (`messages.branch_id` = the user's branch), newest first, full text (only full
scope reads it). Scope other than full (the doctor's summary) → 403 `message.log_full_scope`; no grant → 403
`errors.forbidden`.

`POST /messages/:id/resend` (as built): no body; `id` UUID (422 otherwise). Checked in this order: 404 `message.not_found`
(not a message of the caller's organisation); 409 `message.not_resendable` (status not failed / skipped); 404 patient;
409 `message.patient_inactive`, `message.channel_unavailable`, `message.opted_out` (the original's channel); 422
`message.recipient_missing` / `message.recipient_invalid`; for a message skipped before it had a text (an automatic one
with an empty body) the text is written now from the default template of its type on its channel (patient's language,
else the other — 409 `message.resend_no_template` without one; 422 `message.placeholder_unfilled` when a value is
missing); 422 `message.body_too_long`; 429 rate limits (the same counters as a manual send). Success: 201 `Message`
(status `queued`, `trigger` null, `automatic` false, `sent_by` = the caller, `resend_of_id` = the original, same channel,
subject, body, template, related record and language, `recipient` = the patient's current one), message
`message.queued`; enqueued; audited as a `message` create. A caller whose Messages Read is not full (doctor) gets a
payment message's `subject` / `body` as `null` with `body_withheld: true`. The original is never changed; a failed
message may be resent more than once.

## Consent (§14)

| Method & path | Grant | Body | Response |
|---|---|---|---|
| `GET /patients/:id/consent` | `patients:read` | — | `Consent` |
| `PUT /patients/:id/consent` | `patients:update` | `{ whatsapp_opt_in?, sms_opt_in?, email_opt_in?, marketing_opt_in? }` (booleans, at least one) | `Consent` |

`Consent` = `{ whatsapp_opt_in, sms_opt_in, email_opt_in, marketing_opt_in, consent_date, updated_by: { id, name } |
null, recorded }` (`updated_by` also carries `name_ar`; `consent_date` null when not recorded). PUT: each flag a real
boolean (422 field error otherwise); none sent → 422 `consent.nothing_to_change`; success message
`messages.consent_saved`; 404 for another organisation's patient.

## Notifications (self-service)

| Method & path | Body / query | Response |
|---|---|---|
| `GET /notifications` | `unread` (true/false), `skip`, `take` | `{ items: Notification[], total, skip, take, unread_count }` |
| `PUT /notifications/:id/read` | — | `Notification` (404 when not the caller's) |
| `PUT /notifications/read-all` | — | `{ updated: number, unread_count: 0 }` |

`Notification` = `{ id, type, title, body, action_url, is_read, read_at, created_at }` — title/body rendered from
the stored keys in the request language.

As built (Phase 8): `unread=true` lists the unread ones only, `unread=false` the read ones only, absent or empty = both;
`skip` ≥ 0, `take` 1–100 (default 25) — anything else 422. Order: unread first, then newest first. `total` counts the
filtered list; `unread_count` is always the caller's unread count (cached per user 60 s, `notif:count:<user>`, cleared
on every create / read / read-all). `PUT /:id/read`: `id` UUID (422); 404 `notification.not_found` for someone else's or
a missing one; reading one already read changes nothing (same `read_at`, not audited). Both PUTs take no body — any
field sent → 422 on `body` (`validation.no_body`). `read-all` marks only the caller's. Self-service: signed in, no grant
(§20 note) — every role passes. Names (the user who acted, the patient) are stored in both languages and shown in
Arabic to an Arabic reader when present; days are written as weekday + day + month + year and times as 12-hour, in the
request language (`formatDate` / `formatTime`).

Who is notified (rule 23), active members of the organisation only, never audited:

| Event | Type | To | Keys | `action_url` |
|---|---|---|---|---|
| appointment booked (`created`) | `appointment` | its provider, unless the provider did it | `notification.appointment_created.*` | `/appointments?date=YYYY-MM-DD&appointment=<id>` |
| rescheduled (POST `/:id/reschedule`) | `appointment` | the provider, unless they did it | `…appointment_rescheduled.*` (the new day/time) | the new appointment, on its day |
| cancelled (DELETE) | `appointment` | the provider, unless they did it | `…appointment_cancelled.*` | the appointment, on its day |
| PUT changing day / start time / provider | `appointment` | the provider, unless they did it | `…appointment_updated.*` (the new day/time) | the appointment, on its new day |
| moved to another provider (reschedule or PUT) | `appointment` | new provider: `…appointment_created.*`; old provider: `…appointment_cancelled.*` (the old day/time) | | new: the appointment; old: the cancelled original after a reschedule, `/appointments?date=YYYY-MM-DD` (day only) after a PUT |
| manual message finally failed (worker, or a WhatsApp `failed` report) | `alert` | its sender | `notification.message_failed.*` (`patient`, `channel`) | `/patients/<patient id>?tab=messages`; `event_key` `message-failed:<message id>` |
| daily summary | `system` | each active holder of Message Templates Write, for their branch | `notification.failed_summary.*` (`count`, `date`) | `/messages?status=failed&automatic=true&date_from=<day>&date_to=<day>`; `event_key` `failed-summary:<org>:<day>` |

The daily summary runs in the communication tick for every active organisation, at the first tick inside its send
window: `<day>` = yesterday in the organisation's time zone; `count` = that branch's automatic messages (trigger set)
**created** on `<day>` that are now `failed` — the same rows the link shows (the log filters `created_at`, branch
scoped). Nothing for a branch without a failure, and nothing twice (`event_key` unique per user; a Redis mark
`comm:failed-summary:<org>:<day>` spares the day's later ticks the count). Cleanup (`communication:cleanup`, daily):
read notifications created more than 90 days ago are deleted; unread ones are kept.

## WhatsApp webhook (public, signature-checked)

| Method & path | Request | Response |
|---|---|---|
| `GET /webhooks/whatsapp` | `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge` | 200 with the challenge as plain text when the token matches `WHATSAPP_VERIFY_TOKEN`; 403 otherwise |
| `POST /webhooks/whatsapp` | provider JSON, header `X-Hub-Signature-256: sha256=<hex>` | 200 `{ processed }` after verifying HMAC-SHA256(raw body, `WHATSAPP_APP_SECRET`); 401 bad/missing signature; 404 when the WhatsApp provider is not `meta` |

The challenge reply is the only non-JSON response; it goes through a new `textResponse` helper in
`utils/response.ts` (constitution V — no raw `res.send`). Unknown `provider_message_id`s are ignored.

As built (Phase 9): mounted at `/api/v1/webhooks` in `app.ts` before `express.json()` with `express.raw({ type:
'application/json', limit: '1mb' })` (and before the audit middleware). Order of checks: 404 `errors.route_not_found`
unless `WHATSAPP_PROVIDER=meta` (read at request time); GET — 403 `webhook.verification_failed` unless `hub.mode` is
`subscribe`, `hub.verify_token` equals `WHATSAPP_VERIFY_TOKEN` (constant-time) and `hub.challenge` is 1–256 characters,
then 200 `text/plain` (+ `nosniff`) with the challenge; POST — 401 `webhook.invalid_signature` unless
`X-Hub-Signature-256` is `sha256=<hex>` of HMAC-SHA256(raw body, `WHATSAPP_APP_SECRET`) (constant-time, length checked
first; hex case ignored), then 400 `webhook.invalid_payload` unless the body is a JSON object, then 200 `{ processed }`
= the number of reports that changed a message. Reports read: `entry[].changes[].value.statuses[]` with `id` (≤ 128) and
`status` ∈ sent / delivered / read / failed — anything else (incoming messages, other statuses) is skipped. Matched to
WhatsApp messages by `provider_message_id`; applied when `canMove(current, reported)` (a conditional update, retried
on a concurrent change): `delivered` → `delivered_at`, `read` → `read_at`, `failed` → `failed_at` and `error_message`
`message.fail.provider: WhatsApp <code>: <errors[0].title>`; the time is the report's `timestamp` (Unix seconds), else
now. A report older than the status (delivered after read, failed after read, a repeat) changes nothing. A manual
message failed by a report is told to its sender (as a send failure). Not audited.

## Audit (§17)

| Write | Entry |
|---|---|
| template create / update | registry `message_templates` (create / update with diff) |
| settings update | service-recorded `communication_settings` update with diff |
| consent update | registry-style entry `marketing_consent` update with diff (entity id = patient id) |
| manual send / resend | service-recorded `message` create — `{ channel, recipient, template_id, template_type, related, resend_of_id }` (no body) |
| notification read / read-all | service-recorded `notification` update — `{ is_read }` / `{ count }` |
| automatic messages, worker state changes, webhook reports | none — the `messages` row (status, times, attempts, error) is the trail (Complexity Tracking) |
