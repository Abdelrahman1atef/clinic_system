# API Contract: Patient Segmentation and Marketing Consent (024)

Base `/api/v1`, JSON envelope `{ status, message, data | error }` (constitution V); the CSV export is the one file
response (`fileResponse`). Lists return `{ items, total, skip, take }` (`skip` ≥ 0, `take` 1–100, default 25). Every
route needs a JWT. Errors are translation keys (`req.t`); field errors as 023 (`{ field, key, params? }`). Grants per
MVP v1.19 §20 notes — no new rows.

| Grant shorthand | Meaning |
|---|---|
| **SR** | `segmentation:read` (Owner, Admin) |
| **SW** | `segmentation:write` (Owner, Admin) |
| **SW+MS** | `segmentation:write` **and** `messages:send` (`requirePermissions`) |

## Filter

```json
{ "logic": "AND", "conditions": [
  { "field": "last_visit_date", "operator": "more_than_days_ago", "value": 180 },
  { "field": "has_upcoming_appointment", "operator": "eq", "value": false },
  { "field": "marketing_opt_in", "operator": "eq", "value": true }
] }
```

Refusal (422 `errors.validation_error`): `error` = `[{ field: 'filters.conditions[<i>]', key:
'segment.filter.<reason>', params? }]` with reasons `unknown_field`, `operator_not_allowed`, `invalid_value`,
`empty_list`, `list_too_long`, `range_order`; `filters.conditions` `segment.filter.too_many_conditions`;
`filters.logic` `segment.filter.invalid_logic`.

## Segments

| Method & path | Grant | Body / query | Response |
|---|---|---|---|
| `POST /segments/preview` | SR | `{ filters }` | `Preview` |
| `GET /segments/options` | SR | — | `{ cities: string[], countries: string[], nationalities: string[], tags: string[], referral_sources: string[], genders: string[], branches: { id, name, name_ar }[] }` |
| `POST /segments` | SW | `{ name, description?, filters }` | 201 `Segment` |
| `GET /segments` | SR | `q`, `skip`, `take` | `{ items: Segment[], total, skip, take }` (not deleted, newest first) |
| `GET /segments/:id` | SR | `skip`, `take` (patients page) | `Segment` + `{ patients: { items: PatientRow[], total, skip, take }, marketing: Eligible }` — evaluated now; `patient_count` / `counted_at` refreshed |
| `PUT /segments/:id` | SW | any of `{ name, description, filters }` | `Segment` |
| `DELETE /segments/:id` | SW | — | `{ id, deleted_at }` (soft delete) |
| `POST /segments/:id/export` | SR | `{ marketing_only?: boolean }` | `text/csv; charset=utf-8` attachment `segment-<slug>-<YYYY-MM-DD>.csv` |

- `Segment` = `{ id, name, description, filters, patient_count, counted_at, created_by: PersonRef, updated_by:
  PersonRef | null, created_at, updated_at }`.
- `Preview` = `{ count, marketing: Eligible, sample: PatientRow[] }` (first 20 by patient number).
- `Eligible` = `{ opted_in, whatsapp, sms, email }` — matched patients with marketing consent, and of them those
  eligible per channel (channel opt-in + usable recipient, research R4).
- `PatientRow` = `{ id, patient_number, name, name_ar, gender, age, phone, city, last_visit_date, total_visits,
  outstanding_balance, marketing_opt_in }`.
- Errors: 404 `segment.not_found` (other organisation or deleted); 409 `segment.name_taken` (field `name`); 422 name
  1–120, description ≤ 500, filter errors above; export 422 `segment.export_too_large` (param `max` 50 000).
- Export columns (header labels `segment.export.columns.*` in the request language), in order: `patient_number`,
  `first_name`, `middle_name`, `last_name`, `first_name_ar`, `middle_name_ar`, `last_name_ar`, `gender`, `age`,
  `date_of_birth`, `phone`, `whatsapp_number`, `email`, `city`, `country`, `nationality`, `preferred_language`, `tags`,
  `referral_source`, `registration_date`, `last_visit_date`, `total_visits`, `outstanding_balance`, `whatsapp_opt_in`,
  `sms_opt_in`, `email_opt_in`, `marketing_opt_in`. Enum and boolean cells as labels of the request language; dates
  `YYYY-MM-DD`; amounts `0.00`; tags `; `-joined; formula cells prefixed with `'`; UTF-8 BOM; CRLF.
- Audit: create / update / delete by the middleware (`segments` registry entry); export recorded by the service as action
  `export`, entity `segment`, `changes: { rows: { before: null, after: n }, marketing_only: { before: null, after: b } }`;
  `POST /segments/preview` not recorded (`unaudited`).

## Campaigns

| Method & path | Grant | Body / query | Response |
|---|---|---|---|
| `POST /segments/:id/send-message/preview` | SW+MS | `CampaignInput` | `Plan` |
| `POST /segments/:id/send-message` | SW+MS | `CampaignInput` | 201 `Campaign` (status `scheduled`), message `campaign.created` |
| `GET /campaigns` | SR | `status`, `skip`, `take` | `{ items: Campaign[], total, skip, take }` newest first |
| `GET /campaigns/:id` | SR | — | `Campaign` + `{ messages: { queued, sent, delivered, read, failed, skipped } }` |
| `GET /campaigns/:id/recipients` | SR | `status` (`pending` / `released` / `excluded`), `skip`, `take` | `{ items: RecipientRow[], total, skip, take }` |
| `POST /campaigns/:id/cancel` | SW+MS | — (no body) | `Campaign` (status `cancelled`) |

- `CampaignInput` = `{ name?, channel, content: { ar?: Part, en?: Part }, start_at?: ISO }`, `Part` = `{ template_id? ,
  body?, subject?, custom_message? }` — a template **or** a body per part.
- `Plan` = `{ audience: { matched, eligible, excluded: { [CampaignExclusion]: n } }, texts: { ar?: Rendered, en?:
  Rendered }, channel, start_at }`, `Rendered` = `{ subject, body, length, limit, unfilled: string[], sample_patient:
  { id, name, name_ar } | null }` — body with the opt-out line (unless an approved WhatsApp template).
- `Campaign` = `{ id, name, segment: { id, name, deleted }, channel, languages: ('ar'|'en')[], content (texts as
  copied), status, scheduled_at, started_at, completed_at, cancelled_at, cancelled_by: PersonRef | null, cancel_reason,
  matched_count, eligible_count, excluded_counts, released_count, created_by: PersonRef, created_at }`.
- `RecipientRow` = `{ id, patient: { id, patient_number, name, name_ar }, status, exclusion, released_at, message: {
  id, status, sent_at, delivered_at, read_at, failed_at, error_message } | null }`.
- Create / preview refusals, in this order: 404 `segment.not_found`; 422 shapes (`name` 1–120, `channel` enum, `content`
  needs `ar` or `en` — `campaign.content_required`, a part needs a template or a body — `campaign.part_required`,
  `custom_message` ≤ 1 000, `start_at` ISO); 409 `message.channel_unavailable` (param channel); 404
  `message_template.not_found`; 422 `campaign.template_invalid` (inactive, not `marketing`, other channel or language);
  422 `campaign.placeholder_not_allowed` (param placeholder); 422 `campaign.subject_required` (e-mail own text); 422
  `campaign.start_invalid` (past or > 30 days); 422 `campaign.body_too_long` (param `limit`, language); 422
  `campaign.no_eligible_recipients`; 422 `campaign.audience_too_large` (param `max` 10 000).
- Cancel: 404 `campaign.not_found`; 409 `campaign.not_cancellable` (completed / cancelled); any body field 422
  `validation.no_body`.
- Audit: creation recorded by the campaign service (`campaign` create — name, segment_id, channel, languages,
  scheduled_at, eligible; never the text) — `send-message` is `selfAudited` on `segments`; cancel recorded by the
  middleware (`campaigns` registry entry, update with diff). The dry run is not recorded.

### Runner (no route — `campaign:tick` every minute, research R9)

Per organisation, under a Redis lock `campaign:org:<id>` (55 s): start due campaigns inside the marketing window
(conditional `scheduled → sending`, evaluate copied filters, caps → system cancel + notification, recipients created);
release up to `CAMPAIGN_RATE_PER_MINUTE` pending recipients (oldest campaign first) through
`messageService.queueCampaignMessage`; complete campaigns without pending recipients (conditional `sending →
completed`, one notification). Notifications: `notification.campaign_completed.*` / `notification.campaign_cancelled.*`,
type `system`, link `/marketing/campaigns/<id>`, `event_key` `campaign:<id>`.

## Changed 023 routes

| Route | Change |
|---|---|
| `POST /messages/send` | a template of type `marketing` → 422 `message.marketing_campaign_only` (checked right after the template is loaded) |
| `GET /messages`, `GET /patients/:id/messages` | `MessageRow` gains `campaign: { id, name } \| null`; `type=marketing` filters campaign messages. Campaign messages have `trigger = null`, so they are `automatic: false` and the 023 `automatic=false` filter lists them with manual messages — `type=marketing` isolates them |
| `POST /messages/:id/resend` | a campaign message → 409 `message.campaign_not_resendable` (after `message.not_resendable`; MVP §14 rule 17, §21 Segmentation #14) |
| `POST/PUT /message-templates` | `type` accepts `marketing` (common placeholders only) |
| `GET /communication-settings` | + `marketing_window_start`, `marketing_window_end` |
| `PUT /communication-settings` | + `marketing_window_start?`, `marketing_window_end?` (HH:mm; start < end on the merged pair → 422 `communication.marketing_window_order`) |
| `GET /patients/:id/consent` | `Consent` + `marketing_method`, `marketing_changed_at`, `marketing_changed_by: PersonRef \| null` |
| `PUT /patients/:id/consent` | + `marketing_method?` ∈ `in_person` / `phone` / `signed_form` (default `in_person` when `marketing_opt_in` changes); `patient_reply` → 422 |
| `POST /webhooks/whatsapp` | also reads `entry[].changes[].value.messages[]`: a stop reply (rule 20) → marketing off for the matching patients; response `{ processed, opted_out }` |
