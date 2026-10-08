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

`Message` / `MessageRow` = `{ id, patient: { id, name, patient_number }, channel, recipient, subject, body (null when
withheld), body_withheld, status, template: { id, name } | null, template_type, trigger, automatic, sent_by: { id,
name } | null, attempts, error_message, related: { type, id } | null, resend_of_id, sent_at, delivered_at, read_at,
failed_at, created_at }`.

Send refusals: 403 grant; 404 patient (or not readable); 409 `message.opted_out` (param channel); 422
`message.placeholder_unfilled` (param placeholders), `message.body_too_long`, `message.recipient_missing`,
`message.recipient_invalid`, `message.template_inactive`, `message.template_channel_mismatch`; 409
`message.patient_inactive`; 429 `message.rate_limited_user` / `message.rate_limited_patient`. A related record must
belong to the patient (404 otherwise). Resend refusals: 409 `message.not_resendable`.

## Consent (§14)

| Method & path | Grant | Body | Response |
|---|---|---|---|
| `GET /patients/:id/consent` | `patients:read` | — | `Consent` |
| `PUT /patients/:id/consent` | `patients:update` | `{ whatsapp_opt_in?, sms_opt_in?, email_opt_in?, marketing_opt_in? }` (booleans, at least one) | `Consent` |

`Consent` = `{ whatsapp_opt_in, sms_opt_in, email_opt_in, marketing_opt_in, consent_date, updated_by: { id, name } |
null, recorded }`.

## Notifications (self-service)

| Method & path | Body / query | Response |
|---|---|---|
| `GET /notifications` | `unread` (true/false), `skip`, `take` | `{ items: Notification[], total, skip, take, unread_count }` |
| `PUT /notifications/:id/read` | — | `Notification` (404 when not the caller's) |
| `PUT /notifications/read-all` | — | `{ updated: number, unread_count: 0 }` |

`Notification` = `{ id, type, title, body, action_url, is_read, read_at, created_at }` — title/body rendered from
the stored keys in the request language.

## WhatsApp webhook (public, signature-checked)

| Method & path | Request | Response |
|---|---|---|
| `GET /webhooks/whatsapp` | `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge` | 200 with the challenge as plain text when the token matches `WHATSAPP_VERIFY_TOKEN`; 403 otherwise |
| `POST /webhooks/whatsapp` | provider JSON, header `X-Hub-Signature-256: sha256=<hex>` | 200 `{ processed }` after verifying HMAC-SHA256(raw body, `WHATSAPP_APP_SECRET`); 401 bad/missing signature; 404 when the WhatsApp provider is not `meta` |

The challenge reply is the only non-JSON response; it goes through a new `textResponse` helper in
`utils/response.ts` (constitution V — no raw `res.send`). Unknown `provider_message_id`s are ignored.

## Audit (§17)

| Write | Entry |
|---|---|
| template create / update | registry `message_templates` (create / update with diff) |
| settings update | service-recorded `communication_settings` update with diff |
| consent update | registry-style entry `marketing_consent` update with diff (entity id = patient id) |
| manual send / resend | service-recorded `message` create — `{ channel, recipient, template_id, template_type, related, resend_of_id }` (no body) |
| notification read / read-all | service-recorded `notification` update — `{ is_read }` / `{ count }` |
| automatic messages, worker state changes, webhook reports | none — the `messages` row (status, times, attempts, error) is the trail (Complexity Tracking) |
