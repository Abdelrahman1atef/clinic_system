# Data Model — 005 auth-refresh-tokens

No PostgreSQL changes. Redis keys (all namespaced, all with TTL):

| Key | Type | Value | TTL |
|---|---|---|---|
| `refresh:<token>` | string (JSON) | `{ user_id, organization_id, branch_id, user_agent, issued_at }` | `JWT_REFRESH_EXPIRES_IN` (7d) |
| `refresh:user:<user_id>` | set | tokens of the user | renewed to 7d on each add |
| `login:fail:<user_id>` | string (int) | consecutive failures | `LOGIN_LOCK_MINUTES` |
| `login:lock:<user_id>` | string | `1` | `LOGIN_LOCK_MINUTES` |
| `reset:<token>` | string | `user_id` | `PASSWORD_RESET_TTL_MINUTES` (60) |

> **Amended 2026-11-06 (DOC-02):** The key names above are as of 005. Today (`server/src/modules/auth/auth.constants.ts:8-21`) `refresh:<sha256 of token>` and `reset:<sha256 of token>` are keyed by the hash (Redis never holds a raw token, 026 R3), with extra keys `refresh:grace:<hash>`, `refresh:used:<hash>` and `auth:revoked-before:<user>`; and since 035 the lock-out keys are `login:fail:<identity_id>` and `login:lock:<identity_id>` (the person, not the staff row: `auth.service.ts:282-294`, `auth.repository.ts:135-150`).

## Environment (App. B)

`JWT_EXPIRES_IN=15m` (exists), `JWT_REFRESH_EXPIRES_IN=7d`, `LOGIN_MAX_FAILURES=5`, `LOGIN_LOCK_MINUTES=15`, `PASSWORD_RESET_TTL_MINUTES=60`, `CLIENT_URL=http://localhost:5173`, `SMTP_HOST`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`.

## Endpoint contracts

### POST /api/v1/auth/login (public)
Body `{ email, password }`. 200: `{ token, refresh_token, expires_in: 900, user: {…, roles, permissions} }`.
401 `errors.invalid_credentials` · 403 `errors.account_inactive` · **423** `errors.account_locked` (message includes remaining minutes) · 503 `errors.service_unavailable` (Redis down).

### POST /api/v1/auth/refresh (public)
Body `{ refresh_token }`. 200: `{ token, refresh_token, expires_in }` (rotated). (Amended 2026-11-06, DOC-02: superseded by 026 - no body, the token travels in the `clinic_rt` cookie; see `spec.md` FR-002.) 401 `errors.invalid_refresh_token` (unknown/used/expired/user inactive). 400 validation when missing.

### POST /api/v1/auth/logout (authenticated)
Body `{ refresh_token?, all?: boolean }`. 200 `messages.logout_success` always; revokes the token (or all of the caller's tokens).

### POST /api/v1/auth/forgot-password (public)
Body `{ email }`. 200 `messages.forgot_password_sent` regardless of existence. Side effect for active accounts: reset token (60 min) + email with `CLIENT_URL/reset-password?token=…`.

### POST /api/v1/auth/reset-password (public)
Body `{ token, newPassword }`. 200 `messages.password_reset_success`; 400 `errors.invalid_reset_token`; 400 validation (`newPassword` weak).

## Locale keys

Server `errors`: `invalid_refresh_token`, `account_locked`, `invalid_reset_token`, `service_unavailable`; `messages`: `token_refreshed`, `logout_success`, `forgot_password_sent`, `password_reset_success`; `fields`: `refresh_token`, `all`; `mail`: `reset_subject`, `reset_greeting`, `reset_body`, `reset_ignore`.
Client `login`: `forgot_password`; `auth`: `forgot_title, forgot_hint, send_link, sent_hint, back_to_login, reset_title, reset_hint, new_password, confirm_password, passwords_mismatch, reset_button, reset_success, invalid_link, session_expired`.
