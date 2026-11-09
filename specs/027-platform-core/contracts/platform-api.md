# Contract: Platform API (`/api/v1/platform/*`)

Envelope: `{ status, message, data | error }` (`utils/response.ts`), messages in the request language. Every route
runs: `requireAllowedAddress` → `authenticatePlatform` (except the sign-in routes) → `requirePlatformPermission` →
validator → controller, wrapped by `platformAudit`. A clinic token → 401 `errors.platform_unauthorized`. A refused
address → **404** plain (the console's existence is not revealed). Step-up routes without a fresh code → 403
`errors.step_up_required`. Permission keys refer to `contracts/platform-matrix.md`.

## Auth (`modules/platform-auth`)

Sign-in routes (`login`, `factor/setup`, `factor/confirm`, `factor/verify`, `refresh`, `logout`, `accept-invite`) run
allowed address → per-address limit → validator → controller → platform audit, without a platform token (constitution
1.3.1); they are authenticated by the challenge token, the invitation token or the `clinic_prt` cookie.

| Method & path | Body | Answer | Notes |
|---|---|---|---|
| POST `/auth/login` | `{ email, password }` | 200 `{ challenge: 'code' \| 'factor_setup', challenge_token }` | Per-address limit `platform-signin`; shared failure counter; 401 `errors.invalid_credentials`; 423 `errors.account_locked` `{ retry_after_seconds }` |
| POST `/auth/factor/setup` | `{ challenge_token }` | 200 `{ otpauth_uri, secret }` | `pending_factor` only; secret shown once |
| POST `/auth/factor/confirm` | `{ challenge_token, code }` | 200 `{ recovery_codes: string[10], access_token, admin }` + `Set-Cookie clinic_prt` | Status → `active`; codes shown once |
| POST `/auth/factor/verify` | `{ challenge_token, code? , recovery_code? }` | 200 `{ access_token, admin, recovery_codes_left }` + cookie | Replay refused 401 `errors.code_already_used`; recovery-code use e-mails the admin |
| POST `/auth/refresh` | — (cookie) | 200 `{ access_token, admin }` + rotated cookie | Same-site check (`ADMIN_URL`, `X-Requested-With: clinic-admin`); idle > 15 min → 401 `errors.platform_session_idle` |
| POST `/auth/logout` | — (cookie) | 200 | Same-site check |
| POST `/auth/step-up` | `{ code }` | 200 `{ valid_until }` | Sets the 5-minute step-up for the session |
| GET `/auth/me` | — | 200 `{ admin: { id, name, email, role, status }, recovery_codes_left }` | |
| POST `/auth/change-password` | `{ current_password, new_password }` | 200 | Step-up; §6 rule 7; e-mail |
| POST `/auth/recovery-codes` | — | 200 `{ recovery_codes }` | Step-up; old set invalid; e-mail |
| POST `/auth/accept-invite` | `{ token, password }` | 200 `{ challenge: 'factor_setup', challenge_token }` | Public (address-checked); single-use 60-min token |

`admin` shape: `{ id, name, email, role }`. Access token: HS256 `PLATFORM_JWT_SECRET`, `aud: 'platform'`, 10 min.

## Operate (`modules/platform-tenant`, `platform-usage`, `platform-health`, `platform-support`)

| Method & path | Permission | Answer / body | Step-up |
|---|---|---|---|
| GET `/overview` | `overview:read` | `{ by_status: {status: n}, created_7d, created_30d, messages_today: {whatsapp, sms, email}, queues: {name: {waiting, active, delayed, failed}}, errors_last_hour }` | |
| GET `/tenants?q&status&type&country&page&page_size` | `tenants:read` | `{ items: TenantRow[], total, page, page_size }` | |
| GET `/tenants?…&format=csv` | `tenants:export` | `text/csv` (formula guard) | |
| POST `/tenants` | `tenants:create` | body `{ organization: { name, name_ar?, type, slug, country, currency, timezone, locale }, branch: { name, name_ar?, code, country }, owner: { first_name, last_name, email } }` → 201 `{ tenant }` | ✓ |
| GET `/tenants/:id` | `tenants:read` | `{ tenant: TenantDetail }` | |
| PATCH `/tenants/:id` | `tenants:update` (+ `tenants:plan` for `subscription_plan`) | body: any of `name`, `name_ar`, `type`, `country`, `subscription_plan` → `{ tenant }` | ✓ |
| GET `/tenants/:id/status-history` | `tenants:read` | `{ items: [{ from_status, to_status, reason, admin, created_at }] }` | |
| POST `/tenants/:id/suspend` | `tenants:suspend` | `{ reason }` → `{ tenant }` | ✓ |
| POST `/tenants/:id/reactivate` | `tenants:suspend` (from suspended) / `tenants:cancel` (from cancelled) | `{ reason }` → `{ tenant }` | ✓ |
| POST `/tenants/:id/cancel` | `tenants:cancel` | `{ reason }` → `{ tenant }` | ✓ |
| GET `/tenants/:id/staff` | `tenants:read` | `{ by_role: {slug: n}, items: [{ id, name, email, roles, status, last_login_at, locked }] }` | |
| GET `/tenants/:id/branches` | `tenants:read` | `{ items: [{ id, name, name_ar, code, country, is_main, status }] }` | |
| GET `/tenants/:id/usage?from&to` | `tenants:read` | `{ items: TenantUsageDaily[] }` (≤ 366 days) | |
| GET `/tenants/:id/audit-logs?page` | `audit:read` | platform audit entries of the tenant | |
| GET `/tenants/:id/channels` | `tenants:read` | `{ items: [{ channel, provider, connection, status, sender, reply_to, credentials_hint, verified_at, last_error, last_error_at }] }` — never a secret | |
| PUT `/tenants/:id/channels/:channel` | `channels:write` | body `{ provider, sender, reply_to?, credentials: {...}, whatsapp_business_account_id?, whatsapp_phone_number_id? }` → setting (write-only credentials) | ✓ |
| POST `/tenants/:id/channels/:channel/verify` | `channels:verify` | → setting with new status | |
| POST `/tenants/:id/channels/:channel/disable` | `channels:write` | `{ reason }` → setting | ✓ |
| POST `/tenants/:id/channels/:channel/platform-default` | `channels:write` | `{ enabled: boolean, reason }` → setting | ✓ |
| GET `/staff?email` | `tenants:read` | `{ items: [{ user_id, name, email, organization: {id, name, slug, status}, roles, status, last_login_at, locked }] }` (≤ 20) | |
| POST `/tenants/:id/users/:userId/reset-link` | `support:act` | `{ reason }` → 200 | |
| POST `/tenants/:id/users/:userId/unlock` | `support:act` | `{ reason }` → 200 | |
| POST `/tenants/:id/users/:userId/revoke-sessions` | `support:act` | `{ reason }` → 200 | |

> **Amended 2026-11-06 (DOC-02):** as built, the three support actions are `POST /staff/:userId/{reset-link,unlock,revoke-sessions}` (no tenant id in the path) and each also needs a fresh step-up code (`requireStepUp`); the search is `GET /staff?q=` (3 to 100 characters) and needs `support:act`, not `tenants:read` (`server/src/modules/platform-support/platform-support.routes.ts:12-15`, validator `platform-support.validator.ts:4`). Whether the extra step-up is intended is an owner confirmation.

| GET `/health` | `health:read` | `{ ready: { database, redis, storage }, queues: {...}, webhook_errors: [{ kind, phone_number_id, at }], failed_messages: [{ organization, count_24h }] }` | |
| POST `/queues/:name/retry-failed` | `queues:retry` | → `{ retried }` (≤ 500) | |

`TenantRow`: `{ id, name, name_ar, slug, type, country, status, branches, active_users, patients, messages_month,
storage_bytes, created_at, last_activity_at }`. `TenantDetail` = row + `{ email, phone, currency, timezone, locale,
subscription_plan, status_changed_at, owners: [{ name, email }] }`.

## Platform

| Method & path | Permission | Notes | Step-up |
|---|---|---|---|
| GET `/audit-logs?admin&organization&action&outcome&from&to&page` | `audit:read` (support: tenant entries + own) | | |
| GET `/audit-logs?…&format=csv` | `audit:export` | recorded as `audit.export` | ✓ |
| GET `/admins` | `admins:manage` | `{ items: [{ id, name, email, role, status, last_login_at, factor_enrolled_at }] }` | |
| POST `/admins` | `admins:manage` | `{ name, email, role }` → invited + e-mail | ✓ |
| PATCH `/admins/:id` | `admins:manage` | `{ role?, status? ('deactivated' \| 'active') }`; last owner protected (409 `errors.last_platform_owner`) | ✓ |
| POST `/admins/:id/reset-factor` | `admins:manage` | not on oneself (409 `errors.cannot_reset_own_factor`) | ✓ |

## Errors (keys, both languages)

`errors.platform_unauthorized`, `errors.platform_forbidden`, `errors.step_up_required`, `errors.code_invalid`,
`errors.code_already_used`, `errors.account_locked`, `errors.platform_session_idle`, `errors.last_platform_owner`,
`errors.cannot_reset_own_factor`, `errors.slug_taken`, `errors.owner_email_taken`, `errors.status_transition_invalid`,
`errors.channel_url_not_allowed`, `errors.channel_verify_failed`, `errors.phone_number_id_taken`.
