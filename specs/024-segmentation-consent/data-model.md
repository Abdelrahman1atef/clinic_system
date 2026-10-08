# Data Model: Patient Segmentation and Marketing Consent (024)

One migration `<ts>_segmentation` (Prisma, recorded — never `db push`), after `20261008110000_message_send_params`.
MVP v1.19 §14 *Segmentation Amendment*, §19 indexes. All new tables: UUID PK, `created_at` / `updated_at`,
snake_case plural (App. A). No permission data step (the Segmentation rows exist since 003).

## Enums

| Enum | Values | Source |
|---|---|---|
| `MessageTemplateType` (023, extended) | + `marketing` | v1.19 §14 rule 13 — `ALTER TYPE … ADD VALUE` |
| `CampaignStatus` | `scheduled`, `sending`, `completed`, `cancelled` | §14 rule 18, §18 |
| `CampaignRecipientStatus` | `pending`, `released`, `excluded` | §14 rules 15–16 |
| `CampaignExclusion` | `no_marketing_consent`, `channel_opted_out`, `no_recipient`, `already_contacted_today`, `patient_inactive` | §14 rules 14–16 |
| `CampaignCancelReason` | `user`, `audience_too_large`, `no_eligible_recipients`, `channel_unavailable` | §14 rules 15, 18 |
| `MarketingConsentMethod` | `in_person`, `phone`, `signed_form`, `patient_reply` | §14 rule 19–20 |

## saved_segments (`SavedSegment`)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK → organizations | |
| name | varchar(120) | required; unique per organisation ignoring case among rows with `deleted_at IS NULL` |
| description | varchar(500)? | |
| filters | jsonb | `{ conditions: Condition[], logic: 'AND' \| 'OR' }`, stored normalised (`shared/segment-filters.ts` `validateFilter`) |
| patient_count | int default 0 | last count (§14 *Computed*); CHECK ≥ 0 |
| counted_at | timestamptz? | when `patient_count` was computed |
| created_by | uuid FK → users | |
| updated_by | uuid? FK → users | |
| deleted_at | timestamptz? | soft delete (rule 9) |
| created_at / updated_at | timestamptz | |

Indexes: **unique** `(organization_id, lower(name)) WHERE deleted_at IS NULL` (hand-written), `(organization_id,
deleted_at, created_at)`.

`Condition` = `{ field, operator, value }` — fields, operators and value shapes per the v1.19 *Supported Filter Fields*
table (`between` → `[from, to]`, `in` → 1–50 values, `is_null` / booleans → `true` / `false`, days → integer 1–3 650).

## campaigns (`Campaign`)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK → organizations | |
| segment_id | uuid FK → saved_segments | the segment it was sent from (may be soft-deleted later) |
| name | varchar(120) | default `<segment name> — <YYYY-MM-DD>` |
| filters | jsonb | copy of the segment's filters at creation (rule 12) |
| channel | `MessageChannel` | one channel (D7) |
| content | jsonb | `{ ar?: ContentPart, en?: ContentPart }` — at least one; `ContentPart = { template_id: uuid \| null, template_name: string \| null, subject: string \| null, body: string, variables: string[], whatsapp_template_name: string \| null, custom_message: string \| null }` copied at creation |
| status | `CampaignStatus` default `scheduled` | state machine below |
| scheduled_at | timestamptz | the start (now or ≤ 30 days ahead) |
| started_at / completed_at / cancelled_at | timestamptz? | |
| cancelled_by | uuid? FK → users | empty when the system cancelled |
| cancel_reason | `CampaignCancelReason`? | |
| matched_count / eligible_count | int default 0 | set at the start; CHECK ≥ 0 |
| excluded_counts | jsonb default `{}` | `{ [CampaignExclusion]: n }`, kept current as recipients are excluded at release |
| created_by | uuid FK → users | sends in their name (`messages.sent_by`) and receives the completion notification |
| created_at / updated_at | timestamptz | |

Indexes: `(organization_id, status, scheduled_at)` (§19 — the runner's query), `(organization_id, created_at)`,
`(segment_id)`.

### Campaign state machine (§18 v1.19)

```
scheduled ──start (tick, inside the marketing window)──▶ sending ──no recipient pending──▶ completed
    │                                                       │
    └──cancel (user, or system at start: rule 15)──▶ cancelled ◀──cancel (user)──┘
```

Allowed: scheduled→sending, scheduled→cancelled, sending→completed, sending→cancelled. Everything else (out of
completed / cancelled, backwards, sending→scheduled) is refused — `shared/campaign-status.ts` `canMoveCampaign`,
unit-tested over all 16 pairs (constitution IX). Every move is a conditional update (`WHERE status = <from>`), so two
runners or a runner and a user cannot both move it.

## campaign_recipients (`CampaignRecipient`)

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | uuid FK → campaigns | |
| patient_id | uuid FK → patients | |
| status | `CampaignRecipientStatus` default `pending` | `pending → released` / `pending → excluded` only |
| exclusion | `CampaignExclusion`? | set when `excluded`; CHECK (`status = 'excluded'`) = (`exclusion IS NOT NULL`) |
| message_id | uuid? FK → messages | set when `released`; **unique where set** |
| released_at | timestamptz? | |
| created_at / updated_at | timestamptz | |

Indexes: **unique** `(campaign_id, patient_id)` (one message per patient per campaign — FR-017), `(campaign_id,
status)`, **unique** `(message_id) WHERE message_id IS NOT NULL`.

Recipients are created at the start (rule 15) — eligible ones `pending`, the others `excluded` with the reason — with
`createMany({ skipDuplicates: true })`. A cancelled campaign's pending recipients stay `pending` and are shown as *not
sent (cancelled)*.

## messages (023, + column)

| Column | Type | Notes |
|---|---|---|
| campaign_id | uuid? FK → campaigns | set on campaign messages; index `(campaign_id, status)` (§19) |

A campaign message: `template_type = 'marketing'`, `trigger = NULL`, `sent_by` = the campaign's `created_by`,
`template_id` = the copied template id (or null for own text), `dedup_key = 'mkt:<patient_id>:<local YYYY-MM-DD>'`
(the 023 partial UNIQUE gives **one marketing message per patient per day** — FR-017), `language` = the part used,
`template_params` = rendered values in `variables` order. Skip reasons added: `message.skip.marketing_opted_out`,
`message.skip.campaign_cancelled`.

## marketing_consents (023, + columns)

| Column | Type | Notes |
|---|---|---|
| marketing_method | `MarketingConsentMethod`? | how marketing consent was last given or withdrawn (rule 19); `patient_reply` only from the webhook (rule 20) |
| marketing_changed_at | timestamptz? | when |
| marketing_changed_by | uuid? FK → users | who (empty for `patient_reply`) |

Existing rows keep `NULL` (the history before 024 is in the audit log).

## organizations (+ columns)

| Column | Type | Notes |
|---|---|---|
| marketing_window_start | varchar(5) default `'09:00'` | HH:mm, organisation time zone; CHECK format |
| marketing_window_end | varchar(5) default `'21:00'` | CHECK format and start < end |

## Validation summary (server; mirrored on the client where the UI checks first)

- Segment: name 1–120 (trimmed), description ≤ 500, filter per `validateFilter` (≤ 20 conditions, `logic` AND/OR).
- Campaign: name 1–120; `channel` enum and set up; `content` has `ar` and/or `en`; per part a `template_id` (active,
  type `marketing`, same channel and language) **or** a `body` (1..channel limit, minus the opt-out line) and, for
  e-mail, a `subject` (1–200); `custom_message` ≤ 1 000; placeholders limited to `COMMON`; `start_at` absent or
  `now < start_at ≤ now + 30 days`.
- Export: `marketing_only` boolean (default false).
- Consent: `marketing_method` ∈ `in_person` / `phone` / `signed_form`.
- Settings: marketing window HH:mm, start < end.

## Configuration (App. B)

`CAMPAIGN_RATE_PER_MINUTE` (1–600, default 60), `SMS_MARKETING_SENDER` (optional, ≤ 20 characters) in
`server/src/config/env.ts` and `.env.example`.

## Seeds

`message-template.seed.ts` `SETS` gains `{ type: 'marketing', channels: ['whatsapp', 'sms', 'email'], texts: MARKETING }`
— six default templates (`seed_key` `marketing.<channel>.<language>`, `is_default = true`) with
`{{patient_first_name}}`, `{{custom_message}}` and `{{clinic_name}}`; e-mail subject `{{clinic_name}}`. Seeding stays
insert-only by `seed_key`, so existing organisations get them at the next boot (`provisionAllOrganizations` →
`communicationService.seedOrganization`).
