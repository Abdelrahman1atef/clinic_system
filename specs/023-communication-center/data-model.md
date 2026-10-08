# Data Model: Communication Center (023)

One migration `<ts>_communication` (Prisma, recorded — never `db push`). MVP v1.18 §13 *Communication Amendment*,
§14 `MarketingConsent`, §19 indexes. All tables: UUID PK, `created_at` / `updated_at`, snake_case plural.

## Enums

| Enum | Values | Source |
|---|---|---|
| `MessageTemplateType` | `appointment_reminder`, `appointment_confirmation`, `follow_up`, `payment_reminder`, `general`, `report` | §13 MessageTemplate.type |
| `MessageChannel` | `whatsapp`, `sms`, `email` | §13 |
| `MessageStatus` | `queued`, `sent`, `delivered`, `read`, `failed`, `skipped` | §13 + v1.18 `skipped` |
| `MessageTrigger` | `appointment_confirmation`, `appointment_reminder_24h`, `appointment_reminder_2h`, `invoice_issued`, `invoice_overdue`, `follow_up_due` | v1.18 rule 15 |
| `MessageRelatedType` | `appointment`, `invoice`, `encounter` | v1.18 field change |
| `NotificationType` | `appointment`, `payment`, `system`, `alert` | §13 Notification.type |

Trigger → template type: confirmation → `appointment_confirmation`; both reminders → `appointment_reminder`;
`invoice_issued`, `invoice_overdue` → `payment_reminder`; `follow_up_due` → `follow_up`.

## message_templates (`MessageTemplate`)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK → organizations | |
| name | varchar(120) | required |
| type | MessageTemplateType | |
| channel | MessageChannel | |
| language | varchar(2) | `ar` / `en` (validator); default `ar` |
| subject | varchar(200)? | required when channel = email |
| body | text | required; length per channel (rule 19) |
| variables | text[] | derived from the body on save (placeholders in order of first appearance) |
| whatsapp_template_name | varchar(120)? | approved WhatsApp template (rule 21); only for channel whatsapp |
| is_default | boolean default false | automation uses it (rule 10) |
| is_active | boolean default true | never deleted |
| seed_key | varchar(80)? | set on seeded templates (`<type>.<channel>.<language>`); insert-only seeding by key |
| created_by / updated_by | uuid? FK → users | |
| created_at / updated_at | timestamptz | |

Indexes: `(organization_id, type, channel, language)` **unique where is_default** (hand-written partial index);
`(organization_id, is_active)`; `(organization_id, seed_key)` unique where set.
Rules: a default must be active (deactivating clears `is_default`); setting `is_default` clears the previous default
of the same combination in the same transaction.

## messages (`Message`)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | also the provider idempotency key |
| branch_id | uuid FK → branches | the patient's branch (or the related record's) |
| patient_id | uuid FK → patients | |
| template_id | uuid? FK → message_templates | |
| template_type | MessageTemplateType | snapshot (`general` for free text) |
| sent_by | uuid? FK → users | empty = automatic |
| trigger | MessageTrigger? | empty = manual |
| channel | MessageChannel | |
| recipient | varchar(255) | canonical phone or e-mail; may be empty text for a skipped message without one |
| subject | varchar(200)? | rendered |
| body | text | rendered |
| status | MessageStatus default `queued` | |
| attempts | smallint default 0 | provider calls made |
| provider_message_id | varchar(128)? | WhatsApp `wamid`, SMS id |
| sent_at / delivered_at / read_at / failed_at | timestamptz? | |
| error_message | text? | last error, or the skip reason key |
| related_entity_type | MessageRelatedType? | |
| related_entity_id | uuid? | |
| dedup_key | varchar(160)? | rule 16, **unique where not null** |
| resend_of_id | uuid? FK → messages | |
| language | varchar(2) default `'ar'` | the language the message was rendered in (the template's; free text: the patient's); CHECK in (`ar`, `en`); the approved WhatsApp template's language code — migration `20261008110000_message_send_params` |
| template_params | text[] default `{}` | the rendered placeholder values in the template's `variables` order — the body parameters of an approved WhatsApp template (rule 21); empty for free text — same migration |
| created_at / updated_at | timestamptz | |

Indexes: `(patient_id, created_at)` (§19), `(branch_id, created_at)`, `(status, created_at)`,
`(provider_message_id)`, `(dedup_key)` unique where set, `(related_entity_type, related_entity_id)`.
Messages are never deleted (communication record of the patient file).

### Message state machine (§18 v1.18)

```
queued ──send ok──▶ sent ──report──▶ delivered ──report──▶ read
   │                  │  └───────────report (read)──────────▲
   │                  └──report failed──▶ failed ◀──report failed── delivered
   ├──permanent error / retries exhausted──▶ failed
   └──patient-level reason at sending time──▶ skipped
```

Allowed: queued→sent, queued→failed, queued→skipped, sent→delivered, sent→read, sent→failed, delivered→read,
delivered→failed. Everything else (including any move out of read / failed / skipped, and backwards) is refused —
`shared/message-status.ts` `canMove(from, to)`, unit-tested exhaustively (constitution IX). *Resend* never moves a
message; it creates a new one.

Skip reason keys (stored in `error_message`): `message.skip.opted_out`, `message.skip.no_recipient`,
`message.skip.no_template`, `message.skip.patient_inactive`. Failure keys: `message.fail.invalid_recipient`,
`message.fail.provider` (+ provider text), `message.fail.channel_unavailable`.

## notifications (`Notification`)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK | |
| user_id | uuid FK → users | recipient |
| type | NotificationType | |
| title_key / body_key | varchar(120) | translation keys, rendered in the reader's language |
| params | jsonb | values for the keys (patient name, date, time, count…) |
| action_url | varchar(255)? | client route |
| event_key | varchar(160)? | **unique per user where set** (daily summary idempotency) |
| is_read | boolean default false | |
| read_at | timestamptz? | |
| created_at / updated_at | timestamptz | |

Indexes: `(user_id, is_read, created_at)`, `(user_id, event_key)` unique where set.
Retention: read notifications older than 90 days are hard-deleted by the daily job (not medical records — §13
rule 23; Complexity Tracking).

## message_automations (`MessageAutomation`)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK | |
| trigger | MessageTrigger | unique per organisation |
| is_enabled | boolean | defaults per rule 14 |
| channels | MessageChannel[] | ordered, 1–3 distinct values |
| offset_minutes | int | invoice_issued: 0–1440 (default 60); invoice_overdue: 1–90 days × 1440 (default 7 days); reminders fixed (1440 / 120); confirmation and follow-up 0 |
| enabled_at | timestamptz? | set when switched on (rule 14) |
| created_at / updated_at | timestamptz | |

Rows are created by `communicationService.seedOrganization` (insert-only) at organisation creation, at boot
(`provisionAllOrganizations`) and by `scripts/seed.ts`; `enabled_at` = that moment for the triggers on by default
(research R9). A missing row means the trigger is off.

## organizations (+ columns)

| Column | Type | Notes |
|---|---|---|
| message_window_start | varchar(5) default `'08:00'` | HH:mm, branch time |
| message_window_end | varchar(5) default `'21:00'` | HH:mm, > start |

## marketing_consents (`MarketingConsent`, §14)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| patient_id | uuid FK → patients, **unique** | one per patient |
| whatsapp_opt_in | boolean default true | |
| sms_opt_in | boolean default true | |
| email_opt_in | boolean default true | |
| marketing_opt_in | boolean default false | |
| consent_date | timestamptz | set on every change |
| updated_by | uuid? FK → users | |
| created_at / updated_at | timestamptz | |

No row = the defaults (read returns them with `recorded: false`); the first `PUT` creates the row.

## Permissions (data step)

New catalogue row `message_templates:write` — Owner ✅, Admin ✅, others ❌. The migration's data step grants it to
existing organisations' Owner and Admin system roles once (custom roles receive none), as 017/019/020 did; replayed
by `tests/migrations/communication-permissions.test.ts`.

## Seeds

`communication.seed.ts` `seedOrganization(orgId)` — insert-only:
- default templates: `appointment_confirmation`, `appointment_reminder`, `follow_up`, `payment_reminder` × channels
  (whatsapp, sms; `payment_reminder` also email) × (ar, en), `is_default = true`; plus `general` (whatsapp, sms, email
  × ar, en) with `{{custom_message}}`;
- the six `message_automations` rows with rule 14 defaults.
Called by organisation creation, boot (`provisionAllOrganizations`) and `scripts/seed.ts` (research R9); the
migration itself only adds the permission data step.
