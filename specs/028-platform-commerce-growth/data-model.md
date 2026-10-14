# Data Model — 028 Platform Commerce and Growth

Mirrors MVP v1.23 §5, §6, §17, §19, §25 part 2 and §26 part 1. Prisma models are PascalCase mapped to snake_case
plural tables (`@@map`); every table has UUID `id`, `created_at`, `updated_at` unless noted. **RLS** = covered by
row-level rules (R1); **global** = exempt list.

## New enums

| Enum | Values |
|---|---|
| `PlanStatus` | active, retired |
| `LimitKey` | users, providers, branches, messages_per_month, storage_bytes |
| `StatusCause` | operator, trial_ended |
| `SupportAccess` | allowed_with_notice, approval_required, off |
| `SupportSessionMode` | read_only, full |
| `SupportSessionStatus` | pending, active, ended, declined, expired |
| `SupportSessionEndReason` | operator, owner, expiry, setting_off, operator_signed_out, operator_changed, target_deactivated |
| `AnnouncementSeverity` | info, warning, critical |
| `AnnouncementRoles` | everyone, owners_admins |
| `SpecialtyStatus` | requested, planned, in_development, beta, partial, available, declined |
| `LeadSource` | demo_request, specialty_request, trial, manual, referral |
| `LeadStatus` | new, contacted, qualified, demo_scheduled, trial, won, lost, nurture |
| `LawfulBasis` | consent, own_request, legitimate_interest |
| `LeadEventKind` | created, status, note, call, assigned, request, demo, merged, converted, consent, erased, anonymised |
| `DemoChannel` | call, whatsapp, video |
| `DemoStatus` | requested, scheduled, done, no_show, cancelled |
| `CampaignHoldReason` | plan_limit |

## Changed tables

**organizations** (RLS on `id`): `+ plan_id` uuid FK → plans (NOT NULL after the data step), `+ trial_ends_at`
timestamptz?, `+ status_cause` StatusCause default operator, `+ support_access` SupportAccess default
allowed_with_notice, `+ mfa_required_for_all` boolean default false, `+ logo_bytes` int?; `- subscription_plan`
(copied into `organization_plan_changes.note` first). Index `(plan_id)`, partial `(trial_ends_at) WHERE status =
'trialing'`.

**organization_status_changes** (RLS): `+ cause` StatusCause default operator; `platform_admin_id` nullable for
*system* transitions (already nullable? — made nullable if not).

**users** (RLS): `+ totp_secret` jsonb? (sealed box), `+ totp_last_step` bigint?, `+ recovery_codes` jsonb? (array of
`{ salt, hash, used_at }`), `+ mfa_enrolled_at` timestamptz?, `+ avatar_bytes` int?.

**patients** (RLS): `+ photo_bytes` int?.

**audit_logs** (RLS): `+ support_session_id` uuid? FK → support_sessions; index `(support_session_id) WHERE NOT NULL`.

**campaigns** (RLS): `+ hold_reason` CampaignHoldReason?, `+ held_at` timestamptz?.

**Child tables gaining `organization_id`** (uuid NOT NULL, FK → organizations, default
`NULLIF(current_setting('app.organization_id', true), '')::uuid`, backfilled from the parent; index leading with
`organization_id`): rooms, working_hours, holidays, provider_schedules, waitlist_entries, documents, perio_exams,
perio_assessments, microbiology_samples, visit_intakes, clinical_imports, messages, diagnoses, procedures,
dental_charts, marketing_consents, patient_coverages, tooth_records, tooth_conditions, tooth_procedures,
treatment_phases, planned_procedures, perio_tooth_readings, perio_sites, invoice_items, insurer_payment_allocations,
campaign_recipients, finding_suggestion_dismissals, role_permissions, user_roles.

Backfill sources: branch-scoped tables ← `branches.organization_id`; diagnoses / procedures ← encounters; dental_charts,
marketing_consents, patient_coverages ← patients; tooth_* ← dental_charts (via tooth_records); treatment_phases ←
treatment_plans; planned_procedures ← treatment_phases; perio_tooth_readings ← perio_exams; perio_sites ←
perio_tooth_readings; invoice_items ← invoices; insurer_payment_allocations ← insurer_payments; campaign_recipients ←
campaigns; finding_suggestion_dismissals ← its encounter / patient; role_permissions, user_roles ← roles.

## New tables

### plans *(global)*
| Column | Type | Notes |
|---|---|---|
| code | varchar(40) | unique `lower(code)` |
| name, name_ar | varchar(120) | |
| price_monthly, price_yearly | decimal(12,2) | SAR; placeholders until D4 |
| currency | varchar(3) | default SAR |
| limits | jsonb | `{ users, providers, branches, messages_per_month, storage_bytes }` — integer ≥ 0 or null (unlimited) |
| module_keys | text[] | validated against `MODULES` |
| is_public | boolean | default false |
| sort_order | int | |
| status | PlanStatus | |
| created_by | uuid? | platform admin |

Seed: `starter`, `clinic`, `multi_branch`, `enterprise` (names EN/AR, placeholder prices 249 / 549 / 1199 / 0 with
`enterprise` priced on request — `price_monthly = 0` is still "paid" for no rule now that C5 removed the paid-plan
trigger), module sets per SAAS_ARCHITECTURE §6.1, `enterprise` = every module, no limits.

### organization_plan_changes *(RLS)*
`organization_id`, `from_plan_id`?, `to_plan_id`, `reason`, `note`?, `platform_admin_id`?, `created_at`. Index
`(organization_id, created_at)`.

### tenant_limit_overrides *(RLS)*
`organization_id`, `limit_key` LimitKey, `value` bigint? (null = unlimited), `reason`, `ends_at` timestamptz,
`set_by` uuid (platform admin). Unique `(organization_id, limit_key)`.

### feature_flags *(global)*
`key` varchar(80) unique, `description`, `description_ar`, `default_enabled` boolean, `starts_at` timestamptz?,
`updated_by` uuid?.

### tenant_feature_overrides *(RLS)*
`organization_id`, `key`, `enabled` boolean, `reason`, `ends_at`, `set_by`. Unique `(organization_id, key)`.

### support_sessions *(RLS — clinic reads its own; the platform reads through the bypass)*
| Column | Type | Notes |
|---|---|---|
| organization_id | uuid | |
| platform_admin_id | uuid | FK platform_admins |
| target_user_id | uuid | FK users |
| mode | SupportSessionMode | |
| ticket_reference | varchar(60) | required |
| reason | varchar(500) | required |
| minutes | smallint | 1–60 |
| status | SupportSessionStatus | |
| requested_at | timestamptz | |
| approved_by_user_id, approved_at | uuid?, timestamptz? | |
| declined_by_user_id, declined_at | uuid?, timestamptz? | |
| started_at, expires_at | timestamptz? | set when active |
| ended_at | timestamptz? | |
| ended_by | SupportSessionEndReason? | |

Indexes `(organization_id, status)`, `(platform_admin_id, status)`. Transitions: pending → active (approved) | declined
| expired (30 min); active → ended. Created *active* directly when no approval is needed.

### platform_passkeys *(global)*
`platform_admin_id`, `name` varchar(60), `credential_id` text unique (base64url), `public_key` bytea, `sign_count`
bigint, `backup_eligible`, `backup_state` boolean, `transports` text[], `last_used_at`?.

### platform_settings *(global)*
`key` varchar(60) PK, `value` jsonb, `updated_by`?, `updated_at`. Row `passkey_required = false`.

### announcements *(global)* / announcement_dismissals *(RLS)*
announcements: `title`, `title_ar` (varchar 160), `body`, `body_ar` (text ≤ 2000), `severity`, `audience` jsonb `{ all,
plan_ids[], specialty_ids[], organization_ids[] }`, `roles` AnnouncementRoles, `starts_at`, `ends_at`, `dismissible`,
`created_by`, `ended_at`?. Index `(starts_at, ends_at)`.
announcement_dismissals: `announcement_id`, `user_id`, `organization_id`, `created_at`; unique `(announcement_id,
user_id)`.

### body_regions *(global)*
`slug` unique, `name`, `name_ar`, `parent_id`?, `anchor_key`?, `sort_order`.

### specialties *(global)* / specialty_status_changes *(global)*
specialties: `slug` unique, `name`, `name_ar`, `parent_id`?, `body_region_ids` uuid[], `status` SpecialtyStatus,
`module_keys` text[], `summary`, `summary_ar`, `coverage` jsonb `[{ text, text_ar, included }]`, `is_featured`,
`sort_order`, `notes`?, `fit_rating`, `market_rating`, `risk_rating` smallint? (0–5).
specialty_status_changes: `specialty_id`, `from_status`?, `to_status`, `note`, `platform_admin_id`, `created_at`.

### organization_specialties *(RLS)*
`organization_id`, `specialty_id`, `is_primary`. Unique `(organization_id, specialty_id)`; partial unique
`(organization_id) WHERE is_primary`.

### leads *(global)*
| Column | Type | Notes |
|---|---|---|
| source | LeadSource | |
| status | LeadStatus | default new |
| lost_reason | varchar(200)? | required when lost |
| name, clinic_name, role, city | varchar? | blanked on erasure |
| email, email_normalized | varchar? | |
| phone, phone_e164 | varchar? | |
| country | varchar(2)? | kept on erasure |
| language | varchar(2)? | |
| specialty_id | uuid? | kept |
| requested_specialty_text | varchar(200)? | blanked |
| plan_interest | varchar(40)?, branches smallint?, staff_size smallint? | kept |
| contact_consent_at, marketing_consent_at, progress_consent_at | timestamptz? | |
| contact_consent_withdrawn_at, marketing_consent_withdrawn_at, progress_consent_withdrawn_at | timestamptz? | |
| consent_text_version | varchar(40)? | |
| lawful_basis | LawfulBasis | |
| contact_origin | varchar(200)? | blanked on erasure |
| entered_by | uuid? | platform admin (manual) |
| utm, first_touch | jsonb? | kept (no personal data) |
| assigned_to | uuid? | platform admin |
| organization_id | uuid? | set on conversion (FK, not a tenancy key) |
| merged_into_id | uuid? | |
| erased_at | timestamptz? | |
| review_flag | boolean | default false |
| notes | text? | blanked |
| last_activity_at | timestamptz | |

Indexes: `(email_normalized) WHERE erased_at IS NULL AND merged_into_id IS NULL`, `(phone_e164)` same predicate,
`(status, assigned_to)`, `(last_activity_at) WHERE organization_id IS NULL AND erased_at IS NULL`, `(specialty_id)`.

### lead_events *(global)*
`lead_id`, `kind` LeadEventKind, `payload` jsonb, `platform_admin_id`?, `created_at`. Index `(lead_id, created_at)`.

### specialty_requests *(global)*
`lead_id`, `specialty_id`?, `free_text` varchar(200)?, `body_region_id`?, `design_partner_interest` boolean,
`notify_on_progress` boolean, `created_at`. Unique `(lead_id, specialty_id)` where specialty set; index
`(specialty_id, created_at)`.

### demo_requests *(global)*
`lead_id`, `preferred_slot` varchar(120)?, `channel` DemoChannel, `status` DemoStatus, `scheduled_at`?.

## State machines (unit-tested tables)

- **Organization status** (027 P10 + 028): trialing → past_due (`trial_ended`, job) → suspended (`trial_ended`, job);
  trialing | past_due | suspended(`trial_ended`) → active (*activate*); past_due | suspended(`trial_ended`) → trialing
  (*extend*); suspended(`operator`) → active only by *reactivate*.
- **Support session**: as above.
- **Lead**: forward along new → contacted → qualified → demo_scheduled → trial → won (skips allowed); any open → lost
  (reason) | nurture; nurture → contacted; won, erased: final for edits.
- **Demo request**: requested → scheduled → done | no_show | cancelled; requested → cancelled.
- **Specialty**: any → any except into available / partial without valid module keys; each change noted.
- **Plan**: active → retired; retired → active (un-retire, owner).

## Validation highlights

- Plan limits: integers ≥ 0 or null; module keys ⊆ `MODULES`, essential keys implicitly included.
- Overrides: `ends_at` in the future, ≤ 2 years; reason 3–500 characters.
- Support session: minutes 1–60, ticket reference 1–60, reason 10–500; target active, same organisation, not an Owner
  for full mode.
- Announcement: `ends_at > starts_at`, `ends_at > now`; audience non-empty; both languages required.
- Lead: at least e-mail or phone; phone canonicalisable with the country; lawful basis required; consent text version
  required when a consent time is given.
- Ratings 0–5; specialty slug `^[a-z0-9-]{2,60}$`.
