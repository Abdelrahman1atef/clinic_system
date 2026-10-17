# Platform API additions — 028

Base `/api/v1/platform`. Every route: allowed address → platform token (`aud=platform`) → platform matrix
(`contracts/platform-matrix.md`) → validator → controller → platform audit (027 chain). **SU** = step-up required
(403 `errors.step_up_required` otherwise). Envelope as everywhere (`{ status, message, data | error }`). Lists take
`page`, `page_size` (≤ 100) and answer `{ items, total, page, page_size }`.

## Modules and plans

| Method & path | Permission | Body / query | Answer / errors |
|---|---|---|---|
| GET `/modules` | plans:read | — | `[{ key, name, name_ar, kind, specialty, resources[], sub_features[] }]` |
| GET `/plans` | plans:read | `?status` | plans with `tenants_count` |
| POST `/plans` | plans:write, SU | `{ code, name, name_ar, price_monthly, price_yearly, limits, module_keys[], is_public, sort_order }` | 201 plan · 409 `errors.plan_code_taken` · 422 `errors.unknown_module` |
| PATCH `/plans/:id` | plans:write, SU | any field but `code` | plan · 409 `errors.stale_version` (`updated_at` in body must match) |
| POST `/plans/:id/retire` · `/unretire` | plans:write, SU | — | plan |
| DELETE `/plans/:id` | plans:write, SU | — | 204 · 409 `errors.plan_in_use` when ever assigned |
| PUT `/tenants/:id/plan` | tenants:plan, SU | `{ plan_id, reason }` | `{ plan, history_entry }` · 409 `errors.plan_retired` |
| GET `/tenants/:id/limits` | tenants:read | — | `{ effective: {…}, plan: {…}, usage: {…}, overrides: [{ limit_key, value, reason, ends_at, set_by }] }` |
| PUT `/tenants/:id/limits/:limit` | tenants:limits, SU | `{ value: int|null, reason, ends_at }` | override |
| DELETE `/tenants/:id/limits/:limit` | tenants:limits, SU | `{ reason }` | 204 |
| GET `/overrides/ending` | tenants:read | `?days=14` | limit and feature overrides ending soon |

## Trials and activation

| Method & path | Permission | Body | Answer / errors |
|---|---|---|---|
| POST `/tenants` (027, extended) | tenants:create, SU | `+ { trial: boolean, plan_id?, specialties?: [{ id, is_primary }], lead_id? }` | as 027 + `trial_ends_at` |
| POST `/tenants/:id/extend-trial` | tenants:trial | `{ days (1–90) | ends_at, reason }` | tenant · 409 `errors.trial_not_extendable` (active, cancelled, operator-suspended) |
| POST `/tenants/:id/activate` | tenants:activate, SU | `{ plan_id, reason }` | tenant · 409 `errors.status_transition_invalid` |

## Features and flags

| Method & path | Permission | Body | Answer / errors |
|---|---|---|---|
| GET `/tenants/:id/features` | tenants:read | — | `[{ key, kind, entitled, read_only, sources: { plan, override?, specialty, flag } }]` |
| PUT `/tenants/:id/features/:key` | features:write, SU | `{ enabled, reason, ends_at }` | override · 422 `errors.essential_module` |
| DELETE `/tenants/:id/features/:key` | features:write, SU | `{ reason }` | 204 |
| GET `/feature-flags` | plans:read | — | flags with override counts |
| PUT `/feature-flags/:key` | features:write, SU | `{ default_enabled, starts_at?, reason }` | flag · 422 `errors.essential_module` |

## Specialties of a tenant

| PUT `/tenants/:id/specialties` | tenants:specialties | `{ specialties: [{ specialty_id, is_primary }] }` (≥ 1, one primary) | list · 422 `errors.specialty_not_assignable` (status not available / partial / beta) |

## Support sessions

| Method & path | Permission | Body / query | Answer / errors |
|---|---|---|---|
| GET `/support-sessions` | support:read_only | `?organization&status&admin` | sessions (no patient data) |
| POST `/tenants/:id/support-sessions` | support:read_only (read_only) / support:full (full), SU | `{ user_id, mode, ticket_reference, reason, minutes }` | 201 session (`status` active or pending) · 403 `errors.support_access_off` · 422 `errors.support_target_invalid` (inactive, other organisation, Owner for full) · 409 `errors.no_active_owner` |
| POST `/support-sessions/:id/open` | session's own operator | — | `{ url }` = `${CLIENT_URL}/support-session#code=<one-time>` · 409 `errors.support_session_not_active` |
| POST `/support-sessions/:id/end` | own operator or platform owner | — | session (`ended_by = operator`) |
| POST `/tenants/:id/users/:userId/factor-reset` | staff:factor_reset, SU | `{ reason }` | 204 (both audit logs, e-mail) |

## Passkeys and settings

| Method & path | Permission | Body | Answer |
|---|---|---|---|
| GET `/auth/passkeys` | own | — | `[{ id, name, created_at, last_used_at, backup_eligible }]` |
| POST `/auth/passkeys/options` | own, SU | — | WebAuthn creation options |
| POST `/auth/passkeys` | own, SU | `{ name, response }` | 201 passkey · 422 `errors.passkey_invalid` |
| DELETE `/auth/passkeys/:id` | own, SU | — | 204 |
| POST `/auth/passkey/options` | challenge token (sign-in) or session (step-up) | `{ challenge_token? }` | WebAuthn request options |
| POST `/auth/passkey/verify` | as above | `{ challenge_token?, response }` | sign-in: session (027 shape) · step-up: `{ step_up_until }` |
| GET `/settings` · PUT `/settings` | settings:write (PUT, SU) | `{ passkey_required }` | settings |

`POST /auth/login` (027) answers, when the admin has passkeys, `factors: ['passkey', 'code']`; a code accepted under
`passkey_required` returns `register_passkey: true` and is recorded as `auth.factor_recovery`.

## Announcements

| GET `/announcements` | announcements:write | `?active` | list |
| POST `/announcements` · PATCH `/announcements/:id` | announcements:write | `{ title, title_ar, body, body_ar, severity, audience, roles, starts_at, ends_at, dismissible }` | 201 / 200 · 422 `errors.announcement_window` |
| POST `/announcements/:id/end` | announcements:write | — | announcement (`ends_at = now`) |

## Registry, leads, demand, funnel (§26)

| Method & path | Permission | Body / query | Answer / errors |
|---|---|---|---|
| GET `/body-regions` · `/specialties` | registry:read | — | trees |
| POST / PATCH `/body-regions[/:id]` · `/specialties[/:id]` | registry:write | fields per data-model (not `status`) | 409 `errors.slug_taken` |
| POST `/specialties/:id/status` | registry:write | `{ status, note }` | specialty · 422 `errors.specialty_modules_missing` |
| POST `/specialties/:id/notify-requesters` | registry:write | — | `{ sent }` (status beta / available only) |
| GET `/leads` | leads:read | `?q&status&source&specialty&assigned&country&review&page` (`format=csv`: leads:export, SU) | list (erased excluded from CSV) |
| POST `/leads` | leads:write | `{ source, contact, interest, consents, lawful_basis, contact_origin, attribution? , request? }` | 201 `{ lead, matched: boolean }` (matched = attached to an existing lead) · 422 `errors.lead_contact_required` |
| GET `/leads/match` | leads:write | `?email&phone&country` | `{ lead? }` (manual-entry warning) |
| GET `/leads/:id` · PATCH `/leads/:id` | read / write | contact, interest, `status`, `lost_reason`, `assigned_to`, consents withdrawal | 409 `errors.lead_erased` · 422 `errors.lead_status_transition` |
| POST `/leads/:id/events` | leads:write | `{ kind: note | call, text }` | event |
| POST `/leads/:id/specialty-requests` · `/demo-requests` | leads:write | per data-model | 201 |
| PATCH `/demo-requests/:id` | leads:write | `{ status, scheduled_at? }` | demo |
| POST `/leads/:id/merge` | leads:write | `{ other_id }` | survivor |
| POST `/leads/:id/erase` | leads:erase, SU | `{ reason }` | 204 |
| GET `/leads/due-for-anonymisation` | leads:read | — | leads due within 30 days |
| POST `/specialty-requests/:id/map` | leads:write | `{ specialty_id }` | request |
| GET `/specialty-demand` | demand:read | `?from&to&country` | `[{ specialty, status, requests_30d, requests_total, qualified, design_partners, countries[], trend, score, unrated[] }]` + `free_text_requests` |
| GET `/funnel` | demand:read | `?from&to&country&specialty&source&campaign&language` | `{ steps: [{ key, count, conversion }], biggest_drop }` |

## Audit actions added

`plan.create|update|retire|delete`, `tenant.plan`, `tenant.limit_override`, `tenant.extend_trial`, `tenant.activate`,
`tenant.feature_override`, `flag.update`, `tenant.specialties`, `support_session.start|request|approve|decline|end|
open|request`, `staff.factor_reset`, `auth.passkey_add|remove`, `auth.factor_recovery`, `auth.factor_downgrade`,
`auth.passkey_counter_regression`, `settings.update`, `announcement.create|update|end`, `registry.*`, `lead.*`,
`lead.export`, `lead.erase`, `lead.anonymise` (system), `trial.transition` (system), `bypass.job` (log only).
