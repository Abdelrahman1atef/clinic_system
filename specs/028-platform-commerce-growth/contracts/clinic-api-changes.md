# Clinic API changes — 028

Base `/api/v1`. All routes keep the 026/027 chain (JWT, tenant status, RBAC, validator, audit) and gain the
entitlement narrowing (MVP §6 rule 23) and, for support tokens, the support-session middleware (§25 P48–P49).

## Errors added

| Code | Status | When |
|---|---|---|
| `errors.module_not_entitled` | 403 | The role grants the pair but the module is off (tool modules; writes of record modules) |
| `errors.feature_not_entitled` | 403 | `requireFeature` refused |
| `errors.plan_limit_reached` | 403 | `{ limit, allowed, used, upgrade_hint }` in `error.details` |
| `errors.support_session_read_only` | 403 | Write in a read-only support session |
| `errors.support_session_forbidden` | 403 | Denied action in any support session |
| `errors.support_session_ended` | 401 | Ended / expired / revoked session (the client shows the "session ended" screen) |
| `errors.mfa_code_invalid` | 401 | Wrong code or recovery code (counts towards lock-out) |
| `errors.mfa_required` | 403 | `DELETE /users/me/factor` by a user on whom it is required |
| `errors.challenge_invalid` | 401 | Expired or used challenge token |

## Sign-in with a second factor (§6 rule 22)

`POST /auth/login` and `POST /auth/reset-password` answer either the session payload (unchanged) or
`{ challenge: 'code' | 'factor_setup', challenge_token, expires_in: 300 }` (no cookie set).

| Route | Body | Answer |
|---|---|---|
| POST `/auth/factor/verify` | `{ challenge_token, code? , recovery_code? }` | session payload (cookie set) |
| POST `/auth/factor/setup` | `{ challenge_token }` or signed-in | `{ secret, otpauth_uri }` |
| POST `/auth/factor/confirm` | `{ challenge_token?, code }` | `{ recovery_codes: string[10] }` + session payload when it came from a challenge |
| GET `/users/me/factor` | — | `{ enrolled, required, recovery_codes_left }` |
| POST `/users/me/factor/recovery-codes` | `{ code }` | `{ recovery_codes }` |
| DELETE `/users/me/factor` | `{ code }` | 204 · 403 `errors.mfa_required` |
| POST `/users/:id/factor/reset` | — (Users Write; not self) | 204 |

Rate limits: the sign-in limiter (026 rule 17) also covers `/auth/factor/verify` and `/auth/factor/confirm`.

## Session payload additions (login, refresh, reset, factor verify, support session)

`user.organization` gains `plan: { id, code, name, name_ar }`, `trial_ends_at`; `user` gains `modules: string[]`,
`read_only_modules: string[]`, `features: string[]`, `mfa: { enrolled, required }`, `support_session?: { id, mode,
operator_name, ends_at }`. `permissions` / `scopes` are already narrowed by entitlements.

`GET /auth/status` gains `trial_days_left?`, `announcements: [{ id, title, body, ends_at }]` (critical, active,
matching — already in the reader's language).

## Support sessions (clinic side)

| Route | Auth | Body | Answer / errors |
|---|---|---|---|
| POST `/auth/support-session` | public; client address must be in `PLATFORM_ALLOWED_IPS` | `{ code }` | `{ token, expires_in, user }` (no cookie, no refresh) · 404 when the address is not allowed or the code is unknown / used / expired |
| POST `/auth/support-session/end` | support token | — | 204 |
| GET `/support-access` | support_access:read | — | `{ setting, sessions: [{ id, mode, operator_name, ticket_reference, reason, status, requested_at, started_at, expires_at, ended_at, ended_by }] }` |
| PUT `/support-access` | support_access:manage | `{ setting }` | `{ setting }` (setting `off` ends active sessions) |
| POST `/support-access/sessions/:id/approve` · `/decline` · `/end` | support_access:manage | — | session · 409 `errors.support_session_not_pending` / `errors.support_session_not_active` |

## Plan, specialties, announcements

| Route | Permission | Answer |
|---|---|---|
| GET `/plan` | plan:read | `{ plan, modules: [{ key, name, entitled, read_only }], limits: [{ key, allowed, used }], overrides, trial_days_left, upgrade_hint: { phone, whatsapp, email } }` |
| GET `/specialties/mine` | any signed-in user | `[{ id, slug, name, name_ar, is_primary }]` |
| POST `/announcements/:id/dismiss` | any signed-in user | 204 (only dismissible, matching announcements) |
| GET `/users/me/alerts` (existing) | — | + announcement items `{ kind: 'announcement', severity, title, body, id, dismissible }` |

## Changed behaviour on existing routes

- Every route of a non-entitled tool module → 403 `errors.module_not_entitled`; writes of a non-entitled record module
  → same; reads continue. `GET /patients/:id/clinical-export` (single patient) is always allowed.
- `POST /users`, `PUT /users/:id` (reactivation, `is_provider: true`), `POST /branches`, `PUT /branches/:id`
  (reactivation; a second active branch needs `org.multibranch`), `POST /documents/*` uploads, photo / avatar / logo
  uploads, `POST /messages/send`, `POST /messages/:id/resend`, campaign start → limit guard.
- `PUT /organizations/:id` accepts `mfa_required_for_all` (Owner only — Organization Write); still ignores `status`,
  plan fields, `support_access` (own route).
- Automatic messages (communication tick) and campaigns follow §25 P37; skipped messages carry
  `errors.plan_limit_reached`.
- Audit list (`GET /audit-logs`) accepts `?support_session=<id>` and returns `impersonator` and `support_session_id`.
