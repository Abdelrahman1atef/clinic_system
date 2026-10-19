# Data Model: Public Site and Self-Service Onboarding (031)

Migration `20261019120000_public_site_onboarding` (additive; one enum value added in its own migration
`20261019110000_user_status_invited` because `ALTER TYPE … ADD VALUE` cannot share a transaction with its use).

## Changed

### `users.status` (enum `UserStatus`)

Adds `invited` — created by an invitation, cannot sign in until accepted (MVP §6 rule 25). Existing values unchanged.

### `organizations`

| Column | Type | Notes |
|---|---|---|
| `signup_at` | timestamptz NULL | set by self-service provisioning (§26 G21) |
| `first_appointment_at` | timestamptz NULL | set once by the first booking (G23) |
| `onboarding_hidden_at` | timestamptz NULL | the checklist was hidden (G22) |

## New (platform-level — no `organization_id`, no row-level policy; the app and bypass roles get table grants through
the default privileges of `prisma/roles.sql`)

### `pending_signups`

| Column | Type | Constraints |
|---|---|---|
| `id` | uuid | PK |
| `email_normalized` | varchar(255) | UNIQUE; lower-cased, trimmed |
| `clinic_name` | varchar(150) | required |
| `clinic_name_ar` | varchar(150) | NULL |
| `owner_first_name`, `owner_last_name` | varchar(100) | required |
| `phone_e164` | varchar(20) | required (canonical with the country, `shared/phone.ts`) |
| `country` | char(2) | required, one of the supported countries |
| `city` | varchar(100) | required |
| `specialty_id` | uuid | FK `specialties.id`, status *available* or *partial* at sign-up |
| `password_hash` | varchar(100) | bcrypt |
| `terms_version` | varchar(40) | required |
| `language` | varchar(2) | `ar` / `en` |
| `attribution` | jsonb | `{ utm, first_touch }` from the journey, may be `{}` |
| `token_hash` | varchar(64) | UNIQUE; SHA-256 of the e-mailed token |
| `expires_at` | timestamptz | created + 24 h |
| `created_at` | timestamptz | default now() |

Index: `expires_at` (daily cleanup of expired rows in the daily job).

### `site_events`

| Column | Type | Constraints |
|---|---|---|
| `id` | uuid | PK |
| `name` | varchar(40) | allow-listed (`landing_view`, `journey_started`, `journey_skipped`, `explore_mode_selected`, `body_region_selected`, `specialty_selected`, `workspace_preview_viewed`, `specialty_request_opened`, `specialty_request_submitted`, `demo_started`, `demo_step_viewed`, `demo_completed`, `cta_clicked`, `demo_request_submitted`, `pricing_viewed`, `plan_selected`, `signup_started`) |
| `props` | jsonb | allow-listed keys only, string values ≤ 64 chars |
| `session_id` | varchar(36) | random per tab (not linked to anyone) |
| `language` | varchar(2) | `ar` / `en` |
| `path` | varchar(200) | path only, no query |
| `occurred_on` | date | the day (UTC) |
| `created_at` | timestamptz | default now() |

Indexes: `(occurred_on, name)`, `(created_at)` for the 13-month cleanup.

## Redis keys

| Key | Value | TTL |
|---|---|---|
| `pow:used:<challenge id>` | `1` | until the challenge expires (≤ 5 min) |
| `invite:<sha256(token)>` | user id | 72 h |
| `invite:user:<user id>` | sha256 of the current token | 72 h |

## State: user invitation

```
(invite) ─► invited ──accept──► active
              │  └─resend──► invited (new link, old one dead)
              └─deactivate──► inactive (link dead)
```

## State: pending sign-up

```
(sign-up) ─► pending ──verify (≤ 24 h)──► clinic provisioned (row deleted)
                │ └─sign-up again / resend──► pending (new token)
                └─expired──► removed by the daily job
```
