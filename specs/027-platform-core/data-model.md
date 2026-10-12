# Data Model: Platform Core (027)

Prisma models (snake_case plural tables via `@@map`, UUID PKs, `created_at` / `updated_at`), one migration
`platform_core` (+ `platform_core_enum` for the enum values — research R16). Contract: MVP v1.22 §5, §17, §19, §25.

## Changed

### `Organization` (`organizations`)

| Field | Type | Rule |
|---|---|---|
| `status` | `OrganizationStatus` | Values `trialing`, `active`, `past_due`, `suspended`, `cancelled` (new: trialing, past_due, cancelled). Platform-owned; removed from `ORGANIZATION_UPDATABLE_FIELDS` |
| `subscription_plan` | String? | Platform-owned (platform owner / finance); removed from the clinic allow-list |
| `type` | `OrganizationType` (new enum `dental_clinic`, `clinic`, `medical_center`, `hospital`, `group`) | Default `dental_clinic` |
| `slug` | VarChar(40), unique | `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$`; backfilled from `name`, deduplicated `-2`, `-3`; never reused |
| `country` | VarChar(2) | ISO 3166-1 alpha-2; backfilled from the main branch's `country` (default `SA`) |
| `status_changed_at` | Timestamp? | Last status change (for the list and 031's retention clock) |

Indexes: unique `(slug)`, `(status)`.

### `AuditLog` (`audit_logs`)

| Field | Change |
|---|---|
| `user_id` | Becomes nullable |
| `impersonator_id` | New, UUID?, FK → `platform_admins.id` |
| — | `CHECK (user_id IS NOT NULL OR impersonator_id IS NOT NULL)`; index `(impersonator_id)` where not null |

The immutable trigger of `20260921150000_audit_logs` is unchanged.

### `TenantChannelSetting` replaces the global channel configuration at send time

No column is removed: the env `WHATSAPP_*` / `SMS_*` / `SMTP_*` values become the platform identity used only for
`platform_default` (MVP v1.22 §13 rule 21).

## New

### `OrganizationStatusChange` (`organization_status_changes`)

| Field | Type | Rule |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK → organizations |
| `from_status`, `to_status` | `OrganizationStatus` | `from_status` null for the creation row |
| `reason` | VarChar(500) | Required (1–500) |
| `platform_admin_id` | UUID? | FK → platform_admins; null only for migration backfill |
| `created_at` | Timestamp | |

Index `(organization_id, created_at)`. Append-only (no update/delete routes).

### `PlatformAdmin` (`platform_admins`)

| Field | Type | Rule |
|---|---|---|
| `id` | UUID | PK |
| `name` | VarChar(120) | Required |
| `email` | VarChar(255) | Unique on `lower(email)` |
| `password_hash` | String? | bcrypt; null until an invited administrator sets it |
| `role` | `PlatformRole` (`platform_owner`, `platform_support`, `platform_finance`, `platform_viewer`) | Fixed roles |
| `status` | `PlatformAdminStatus` (`invited`, `pending_factor`, `active`, `deactivated`) | See state machine |
| `totp_secret` | JSONB? | Sealed box (R8), AAD `platform-admin:<id>:totp:secret` |
| `totp_last_step` | BigInt? | Last accepted RFC 6238 step |
| `recovery_codes` | JSONB | `[{ hash, salt, used_at }]` × 10 (scrypt) |
| `factor_enrolled_at` | Timestamp? | |
| `last_login_at` | Timestamp? | |
| `created_by` | UUID? | FK → platform_admins (null for the bootstrap owner) |
| `created_at`, `updated_at` | Timestamp | |

Lockout counters live in Redis (`platform:fail:<id>`, `platform:lock:<id>`), sessions in Redis
(`platform:refresh:<hash>`, `platform:idle:<sid>`, `platform:stepup:<sid>`).

State machine:

```
invited ──set password (accept-invite)──► pending_factor ──factor set-up──► active
(bootstrap) ─────────────────────────────► pending_factor
active ──factor reset (another owner / CLI)──► pending_factor
active | pending_factor | invited ──deactivate (owner, not the last owner)──► deactivated
deactivated ──reactivate (owner)──► pending_factor
```

Rules: the last `active` `platform_owner` cannot be deactivated or demoted; a `pending_factor` administrator can only
call the factor set-up routes.

### `PlatformAuditLog` (`platform_audit_logs`) — immutable

| Field | Type | Rule |
|---|---|---|
| `id` | UUID | PK |
| `platform_admin_id` | UUID? | FK; null for the bootstrap command and unknown-e-mail sign-ins |
| `role` | `PlatformRole`? | Role at the time |
| `action` | VarChar(80) | e.g. `tenant.list`, `tenant.read`, `tenant.suspend`, `staff.unlock`, `auth.login`, `audit.export` |
| `target_type` | VarChar(40)? | `organization`, `user`, `platform_admin`, `channel`, `queue` |
| `target_id` | VarChar(80)? | UUID or queue name |
| `organization_id` | UUID? | FK → organizations |
| `reason` | VarChar(500)? | Required for lifecycle and support actions |
| `outcome` | `PlatformAuditOutcome` (`success`, `refused`, `failed`) | From the status code |
| `changes` | JSONB? | `{ field: { before, after } }`; secrets and passwords never present |
| `ip_address` | VarChar(45)? | From the trusted proxy |
| `user_agent` | VarChar(500)? | |
| `created_at` | Timestamp | |

Indexes: `(organization_id, created_at)`, `(platform_admin_id, created_at)`, `(action, created_at)`. Trigger
`platform_audit_logs_immutable()` refuses `UPDATE` and `DELETE` (copy of the `audit_logs` trigger).

### `TenantChannelSetting` (`tenant_channel_settings`)

| Field | Type | Rule |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `channel` | `MessageChannel` (existing enum: whatsapp, sms, email) | Unique `(organization_id, channel)` |
| `provider` | VarChar(20) | `meta`, `http`, `smtp` |
| `connection` | `ChannelConnection` (`embedded_signup`, `manual`)? | |
| `status` | `ChannelStatus` (`not_connected`, `connected`, `error`, `disabled`, `platform_default`) | |
| `sender` | VarChar(120)? | Display number, SMS sender name, or e-mail display name |
| `reply_to` | VarChar(255)? | E-mail only |
| `whatsapp_business_account_id` | VarChar(40)? | |
| `whatsapp_phone_number_id` | VarChar(40)? | Unique where not null |
| `endpoint_token` | VarChar(64)? | Random; unique; for manually connected numbers' webhook URL |
| `credentials` | JSONB? | Sealed box (R8), AAD `organization:<org>:<channel>:credentials`; content by provider: meta `{ access_token, app_secret?, pin? }`, http `{ api_url, api_key }`, smtp `{ host, port, user, password }` |
| `credentials_hint` | VarChar(12)? | e.g. `…a1b2` |
| `verified_at`, `last_error_at` | Timestamp? | |
| `last_error` | VarChar(300)? | Provider message, no secret |
| `updated_by` | UUID? | platform admin id (manual) or user id (Embedded Signup) |
| `created_at`, `updated_at` | Timestamp | |

Transitions: `not_connected → connected` (verify OK / Embedded Signup); `connected → error` (send or verify failure
that is permanent, token invalid); `error → connected` (re-verify / reconnect); any → `disabled` (operator);
`disabled → not_connected | connected` (operator); any → `platform_default` (operator); `platform_default →
not_connected` (operator).

### `TenantUsageDaily` (`tenant_usage_daily`)

| Field | Type |
|---|---|
| `organization_id` | UUID FK |
| `date` | Date |
| `users`, `active_users`, `providers`, `branches`, `patients`, `appointments`, `messages_whatsapp`, `messages_sms`, `messages_email`, `documents` | Int |
| `storage_bytes` | BigInt |
| `computed_at` | Timestamp |

Primary key / unique `(organization_id, date)`.

## Validation rules (from FRs)

- Status change: `reason` 1–500 chars; transition allowed by §25 P10; repeat of the current status = no-op 200.
- Create tenant: names (EN required ≤ 255, AR ≤ 255), slug pattern + unique, country ISO-2, type enum, currency ISO
  4217, time zone IANA, locale `ar|en`, branch name / code / country, Owner name + e-mail (unique among users).
- Allowed addresses: each entry a valid IPv4/IPv6 address or CIDR; prefix `/0` and `/1` refused.
- Channel credentials: http `api_url` HTTPS and passing the SSRF guard; smtp port 1–65535; meta token non-empty.
- Support actions and lifecycle actions: `reason` required.
- Usage: one row per `(organization_id, date)`.
