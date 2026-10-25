# C2 — Authentication, authorization, sessions, platform realm

Audit-only static review at HEAD `75bdd10` (branch `042-production-readiness-audit`, 2026-10-25). Nothing was executed
(no npm/jest/node/docker). Every claim below comes from reading code and tests at this commit; tests are cited as
"exists (not executed)". Paths are relative to `server/` unless noted.

"Blocks production" values: **yes** = fix before any real-patient use; **pilot-only** = acceptable for a supervised
pilot with trusted staff, fix before general availability; **no** = backlog.

---

## (a) Auth and session architecture (summary with evidence)

| Area | Implementation | Evidence |
|---|---|---|
| Clinic access token | HS256 JWT signed with `JWT_SECRET`, default TTL `15m` (`JWT_EXPIRES_IN`), custom `iat_ms` claim; **no `aud`/`iss`** on ordinary tokens (support tokens carry `aud:'clinic'`). Verify pins `algorithms:['HS256']` and refuses `aud==='platform'`. | `src/modules/auth/auth.service.ts:102-103`, `:205-206`; `src/middleware/auth.middleware.ts:54-59`; `src/config/env.ts:115-118` |
| Refresh token | 48-byte opaque token, stored only as `sha256` in Redis (`refresh:<hash>`), 7-day TTL renewed on every rotation; cookie `clinic_rt` `HttpOnly; SameSite=Strict; Path=/api/v1/auth; Secure` (Secure enforced in production), host-only (no `Domain`). | `auth.repository.ts:30-38`; `shared/cookies.ts:23-25,56-67`; `config/env.ts:185,374-376` |
| Rotation / grace / reuse | Lua `GETDEL` + grace (20 s) + used marker in one atomic step; grace path answers a fresh access token without rotating; spent token after grace → `revokeUser` (all sessions) + 401 `session_reused`. | `auth.repository.ts:46-64`; `auth.service.ts:477-506`; `auth.constants.ts:96-101,126` |
| Immediate revocation | `auth:revoked-before:<user>` = now, TTL = access TTL; `authenticate` refuses tokens with `iat_ms` before it; Redis error → 503 (fail closed). Support tokens skip it (their session row is the authority). | `auth.repository.ts:103-110`; `auth.middleware.ts:61-69` |
| Revocation triggers | deactivate/password set (`user.service.ts:289`), delete (`:333`), own password change/reset → every membership of the identity (`auth.service.ts:537-540,631,687`), tenant cancel → non-Owners (`platform-tenant.service.ts:305`), tenant deletion (`tenant-deletion.service.ts:207`), platform support revoke / identity factor reset (`platform-support.service.ts:49,74`). Role removal needs none: grants are resolved per request (`middleware/role.middleware.ts:52-68`). | as cited |
| Identity vs membership (035) | Password, factor and lock-out on `identities`; `users` rows are memberships. Sign-in proves the identity (`provePassword`) then `pickMembership` → one membership, or the chooser token. | `auth.service.ts:237-318`; `identity.service.ts:24-67` |
| Chooser token | 32 random bytes, stored hashed (`auth:choose:<sha256>`), 5-min TTL, `GETDEL` single use, bound to identity id + the offered membership ids; `chooseMembership` re-checks `user.identity_id === record.identity_id` then runs the normal `signIn` (factor + hand-over). | `auth.choose.ts:11-32`; `auth.service.ts:321-328` |
| Switch | Bearer + same-site; refused for support tokens; target must share the identity and pass `assertCanSignIn` (membership active, tenant allows); factor asked unless the cookie session carries `factor:true` proven for the current membership; old refresh revoked; audited in both clinics. | `auth.routes.ts:58`; `auth.service.ts:342-370` |
| Hand-over (034) | 32-byte code, hashed, 60 s, `GETDEL`, bound to user + target origin; redeemed only on that origin, behind same-site guard and its own 20/15 min bucket. Refresh from a foreign tenant host → 401 `wrong_host`. | `auth.handoff.ts:44-86`; `auth.routes.ts:33,53`; `auth.service.ts:473-475` |
| Passwords | bcrypt cost 10 (clinic), 12 (platform). Reset token 48 bytes, hashed, `GETDEL`, `PASSWORD_RESET_TTL_MINUTES` (60). Reset ends every session of the identity, then signs in (factor first). First-time password (v1.39) returns a reset-flow token, no session. | `auth.service.ts:29,288-298,621-656`; `auth.repository.ts:141-144`; `platform-auth.service.ts:324,354` |
| Lock-out (AUD-22) | Per-identity counter `INCR` taken **before** the bcrypt check (atomic per request), released on success; per-address `signin` slot likewise (`hitWindow` = MULTI INCR/EXPIRE NX). Same for TOTP sign-in step. | `auth.service.ts:224-276`; `auth.repository.ts:121-137`; `shared/rate-limit.ts:33-40`; `mfa.service.ts:144-163` |
| MFA (clinic) | TOTP ±1 step, replay protection via compare-and-set `totp_last_step < step` on the identity; 10 scrypt-hashed recovery codes consumed by JSON compare-and-swap; secret sealed with AAD `user:<identity_id>:totp`; mandatory for slugs `owner`/`admin` (`MFA_ENFORCE_PRIVILEGED` forced true when `NODE_ENV=production`) or the org-wide flag; self-reset refused; Owner factor reset only by an Owner; shared factor → 409 `factor_shared`. | `shared/totp.ts:11,70-73`; `identity.repository.ts:85-95`; `mfa.service.ts:33-48,117-140,197-205`; `mfa.controller.ts:48`; `config/env.ts:257` |
| Platform realm | Own secret (≥32 chars, must differ from `JWT_SECRET`, required in production), `aud:'platform'`, `iss:'clinic-platform'`, 10-min access, 8-h refresh, 15-min idle marker (not re-armed by refresh — A11a-1), 5-min step-up per session id, cookie `clinic_prt` path `/api/v1/platform/auth`, same-site guard pinned to `ADMIN_URL` + `X-Requested-With: clinic-admin`. Allowed-address list on the whole router (404 otherwise) and in Caddy. | `platform-auth.service.ts:63-81,266-302`; `platform-auth.constants.ts:8-37`; `platform-auth.repository.ts:42-46,95-103`; `security.middleware.ts:70-80`; `platform.router.ts:29-31`; `config/env.ts:322-326,383-391` |
| Passkeys | `@simplewebauthn/server` 14.0.3; RP ID/origin from `ADMIN_URL`; UV required; challenges single-use (`consumeChallenge` = GETDEL); counter regression is flagged in the platform audit but accepted (documented choice). | `platform-auth.passkey.ts:29-30,62-188` |
| Client IP | `req.ip` only, `trust proxy = TRUST_PROXY` (0 dev/test, 1 in the production example); Caddy overwrites `X-Forwarded-For`. | `app.ts:85`; `shared/request-meta.ts:143`; `deploy/env.production.example:109` |
| Case-sensitive routing | App setting before first `app.use`; every `Router(...)` created with `caseSensitive: true` (only match of my grep without it is `dev.routes.ts:49` `buildRouter()`, whose router is case-sensitive at line 19). | `app.ts:90`; `tests/architecture/routing.test.ts:19-36` |
| Tenant status | Checked inside `authenticate` on every clinic request (60-s cache): deleted → 403; cancelled → Owners only (JWT roles); suspended/cancelled → reads + `READ_LIKE_WRITES` only; sign-in and refresh run `assertTenantAllowsSignIn`. | `middleware/tenant-status.middleware.ts:26-38`; `config/tenant-status.ts`; `auth.service.ts:422-437,483,493`; `shared/tenant-status.ts` |
| Entitlements | Every `requirePermission*` narrows grants by entitled modules (record modules keep reads); refusal 403 `module_not_entitled`. Specialty module resources: `dental_chart`→`dental.chart`, `perio_chart`/`microbiology`→`dental.perio`, `perio_chart:analyze`→`dental.perio.research`, `derm_chart`→`derm.chart`. | `permission.service.ts:60-84`; `config/modules.ts:47-51,77,85-86`; `role.middleware.ts:36-43` |
| Support sessions | Platform start needs role + step-up; full mode needs Owner approval and can never target an Owner; read-only can target anyone (approval if the clinic asks); 60-s single-use hand-off code exchanged only from an allowed address; token = JWT with `sid/imp/ro`, no refresh/cookie, `exp` = session end; each request re-checks the session row (5-s cache); deny list + read-only write refusal in `authenticate`; every request recorded in clinic + platform audit. | `support-session.service.ts:153-272`; `auth.routes.ts:36,48-49`; `middleware/support-session.middleware.ts:24-35`; `config/support-session.ts:16-41`; `middleware/audit.middleware.ts:39-81` |

---

## (b) Route-guard inventory

Clinic routers are mounted in `src/app.ts:146-268`; platform routers in `src/platform.router.ts:31-52`; public in
`src/public.router.ts:48-53`. "auth" = `authenticate` (router-level `use` unless noted).

### Clinic realm (`/api/v1`)

| Router file | Mount path | Auth | Permission guard | Notes |
|---|---|---|---|---|
| auth/auth.routes.ts | /auth | mixed | none (self / credential routes) | Public by design: `POST /login` (JSON only, peek limit), `/refresh` + `/logout` (cookie + same-site), `/forgot-password`, `/reset-password` (limits only, **accepts form bodies — C2-02**), `/support-session` (allowed address + limit), `/handoff/redeem` (code + same-site), `/choose` (JSON + same-site + token). Authenticated self routes: `GET /status`, `POST /support-session/end` (**500 for non-support tokens — C2-12**), `/change-password`, `GET /memberships`, `POST /switch` (+ same-site). |
| mfa/mfa.routes.ts `authFactorRoutes` | /auth/factor | challenge token, else auth | none (self) | `/verify`, `/setup`, `/confirm` — **accept form bodies, set the cookie (C2-02)**. |
| mfa/mfa.routes.ts `userFactorRoutes` | /users | per-route auth | self; `/:id/factor/reset` = users:write + Owner rail + self refused | |
| user/user.routes.ts | /users | auth | users:read / users:write | Self: `me/preferences`, `me/alerts`, `me/avatar`, `me/sign-in-email` (current password). `GET /:id/avatar` any member (RLS). Public twin `invitationAcceptRoutes` on `/api/public`. |
| billing-settings `providerFeeRoutes` | /users/:id/fees | auth | services:write | |
| organization | /organizations | auth | organization:read / write | `GET /:id/logo` any member (by design). |
| branch, room, working-hours, holiday | /branches…, /rooms, /working-hours, /holidays | auth | branches:read / write | |
| appointment | /appointments | auth | appointments:read/create/update/delete (+ scope) | `GET /calls` (041) appointments:read; `POST /:id/call` appointments:update. |
| intake | /appointments/:id/intake, /encounters/:id/intake | auth | any/all of appointments, encounters:read/record_intake | |
| invoice (`appointmentInvoiceRoutes`, `encounterInvoiceRoutes`, `encounterNoChargeRoutes`, `encounterConsultationRoutes`, `patientBillingRoutes`, `planInvoiceRoutes`, `invoiceItemRoutes`) | various | auth (per-route for `patientBillingRoutes`) | invoices:* | |
| encounter (+ diagnoses, procedures, visit-category) | /encounters, /diagnoses, /procedures, /appointments/visit-category | auth | encounters:*, any-of record_findings, appointments:read | |
| waitlist | /waitlist | auth | appointments:* | |
| provider | /providers | auth | appointments:read | `PUT /:id/schedule` write behind a read grant; service enforces users:write-or-self (`provider.service.ts:47`). Acceptable. |
| role, permission | /roles, /permissions | auth | roles:read / write | Owner role locked; Owner-only grants list incomplete (C2-01). |
| audit | /audit-logs | auth | audit_logs:read | |
| patient + nested (consent, messages, dental-chart, treatment-plans, documents, perio, perio-history, microbiology, skin, lesions, photo-consents, clinical-export, clinical-imports) | /patients… | auth | patients:*, dental_chart, treatment_plans, documents, perio_chart, microbiology, derm_chart, clinical_data, messages | Clinical export uses `requireAnyPermissionAllowWhenModuleOff` (documented). |
| document | /documents | auth | documents:read/upload | Privacy filter in repository (`document.repository.ts:18`). |
| derm | /derm-lesions, /derm-biopsies, /derm-photo-consents, /procedures/:id/derm-settings | auth | derm_chart:read/write/observe (+documents:upload) | Photo upload refused for support tokens (`derm.service.ts:139`). |
| service, service-category, billing-settings | /services, /service-categories, /billing-settings | auth | services:* | |
| onboarding | /onboarding | auth | organization:read | `POST /hide` is a write under a read grant (known residual). |
| payment, billing, insurer-payment, insurance-company | /payments, /invoices/:id/payments, /billing, /insurer-payments, /insurance-companies… | auth | payments:*, invoices:*, insurance_companies:* | |
| dental | /dental-charts, /teeth, /tooth-conditions | auth | dental_chart:* | |
| treatment-plan | /treatment-plans, /treatment-phases, /planned-procedures | auth | treatment_plans:* | |
| perio, research, microbiology | /perio-exams…, /perio-analytics, /microbiology-samples | auth | perio_chart:*, microbiology:* | |
| clinical-exchange | /report-events, /clinical-exports/cohort, /clinical-imports/:id | auth | **`POST /report-events` has no route guard** — service checks the kind's read grant (`clinical-exchange.service.ts:61-66`). Acceptable. Others clinical_data:*. |
| clinical-catalog, text-suggestion, follow-up | /clinical-catalog, /text-suggestions, /follow-ups | auth | clinical_catalog:*, text_suggestions:read/write (personal vs clinic rows decided in service), follow_ups:read | |
| report | /reports | auth | reports:read + `assertAllowed` scope | |
| message-template, communication, channel | /message-templates, /communication-settings, /communication/channels | auth | message_templates:* | |
| plan-usage | /plan | auth | plan:read | |
| specialty `clinicSpecialtyRoutes` | /specialties | auth | **none** (any member, own clinic) | Acceptable. |
| announcement `clinicAnnouncementRoutes` | /announcements | auth | **none** (dismiss) | Acceptable. |
| support-access | /support-access | auth | support_access:* (Owner-only enforced) | Denied to support sessions. |
| subscription | /subscription | auth | subscription:* (Owner-only) | |
| tenant-export | /tenant-exports | auth except `GET /download/:token` | tenant_data:export (Owner-only) | Download = 5-min single-use token (`tenant-export.service.ts:132-148`). |
| tenant-deletion | /tenant-deletion | auth | tenant_data:delete_confirm | |
| data-request | /data-requests | auth | data_requests:* | |
| tenant-address, tenant-domain | /organization/address, /domains | auth | domains:read / **domains:write (Owner per §20 but self-grantable — C2-01)** | |
| message, notification | /messages, /notifications | auth | messages:*; notifications **none** (user_id-scoped repo `notification.repository.ts:63-70`) | Acceptable. |
| segment, campaign | /segments, /segments/:id/send-message, /campaigns | auth | segmentation:*, messages:send | |
| client-error | /client-errors | auth | **none** (self, by design) | |
| patient-import | /patient-imports | auth | patients:import | |
| webhook, billing-webhook | /webhooks/whatsapp…, /webhooks/payments… | **public** | HMAC/verify token/gateway signature | By design; own rate limit (`app.ts:109`). |
| — | /health, /health/ready | **public** | — | `/ready` lists failing component names only. |
| internal.router.ts | /internal/tls-ask | **public at the API** | optional `TLS_ASK_TOKEN` | Caddy answers 404 for `/internal/*` publicly (`deploy/Caddyfile:67-70`); token required in production only with `TENANT_SUBDOMAINS` (`env.ts:409-411`). |
| dev | /api/v1/dev/* | **public** | — | Mounted only with `DEV_QUICK_LOGIN=true` and explicit `NODE_ENV=development`, loopback only (`dev.routes.ts:12-49`, `dev.constants.ts:17-19`). |

### Public (`/api/public`) — `src/public.router.ts`

`GET /challenge`, `GET /specialties`, `GET /plans`, `POST /specialty-requests`, `POST /demo-requests`,
`GET|POST /unsubscribe`, `GET|POST /signup`, `POST /signup/resend`, `POST /signup/verify` (sets cookie; JSON-only
parser so not form-CSRFable), `POST /events`, `POST /invitations/accept`, `GET /invitations/:token`,
`GET /tenant-host`, `GET /tenant-logo/:slug` — all public by design, PoW + per-address limits on writes; own CORS
without credentials (`public.router.ts:35-45`).

### Platform realm (`/api/v1/platform`)

Every route passes `requireAllowedAddress` (404 otherwise) and `platformAudit` (`platform.router.ts:31-32`). Sign-in
routes (`/auth/login`, `/auth/factor/setup|confirm|verify`, `/auth/accept-invite`: per-address limit; `/auth/refresh`,
`/auth/logout`: same-site pinned to `ADMIN_URL`; `/auth/passkey/*` with a challenge token) carry no platform token by
design. Every other route = `authenticatePlatform` + `requirePlatformPermission(key)` (+ `requireStepUp` on risky
writes); own-account routes key `null`. I compared all 16 platform routers to `tests/platform/routes.fixture.ts:76-200`:
the fixture lists every token-guarded route (platform-tenant 16, platform-billing 14, lead 16, lifecycle 7, plan 7,
specialty 9, auth 11, etc.), and `tests/platform/matrix.test.ts:33-86` walks the router stack against it. No
unguarded platform route found. Caddy blocks `/api/v1/platform*` on the clinic sites (`deploy/Caddyfile:95-112`) and
filters the admin site by `client_ip` (`:164-166`).

---

## (c) Findings

No P0 or P1 finding. Ordered by severity.

### C2-01 — Owner-only `domains:write` and `organization:write` can be given to non-Owner roles (AUD-19 list incomplete after 034)
- **Severity** P2 · **Class** COMPLIANCE QUESTION (code path CONFIRMED) · **Confidence** high
- **Impact**: an Admin (roles:write, users:write) gets Owner-only powers: change the clinic's address/slug, add and
  verify custom domains, change organisation settings (incl. `mfa_required_for_all`). Once an active custom domain
  exists, `appUrlFor` makes it the base of **every** password-reset and invitation e-mail of the clinic, Owner
  included. The Admin can point that domain's DNS at their own server after the TXT check and collect reset tokens.
- **Failure scenario**: Admin `POST /roles {copy_from_role_id: <owner role>}` (the copy drops only
  subscription/support_access/tenant_data) or `PUT /roles/<admin role>/permissions` adding `domains:write`; then
  `PUT /users/<self>/roles` (only the `owner` slug is restricted); then `PUT /organization/address`,
  `POST /domains` + `/verify` on a domain they own; then `POST /auth/forgot-password` for the Owner. Owner MFA limits
  the final step, but a not-yet-enrolled Owner gets `factor_setup`, which the attacker completes.
- **Evidence**: `src/config/permissions.ts:49` (organization:write Owner only), `:146` (domains:write Owner only),
  `:199` (`OWNER_ONLY_RESOURCES = ['subscription','support_access','tenant_data']`); `src/modules/role/role.service.ts:15-19`
  (copy filter), `:56-62` (only `owner` slug locked + owner-only list); `src/modules/user/user.service.ts:39-49`
  (`resolveRoles` checks only the owner slug); `src/modules/permission/permission.service.ts:52`;
  `src/shared/app-url.ts:9-18`; `src/shared/tenant-hosts.ts:92-101`; `src/modules/tenant-domain/tenant-domain.routes.ts:16-19`;
  `tenant-domain.service.ts:102-120` (activation: audit only, no Owner notice).
- **Endpoints**: `PUT /api/v1/roles/:id/permissions`, `POST /api/v1/roles`, `PUT /api/v1/users/:id/roles`,
  `PUT /api/v1/organization/address`, `POST /api/v1/domains`, `PUT /api/v1/organizations/:id`.
- **Requirement**: §20 (Domains Write — Owner; Organization Write — Owner); §6 rule 26 lists only Subscription, Support
  Access and Clinic data (`docs/mvp-specification-v1.md:981-987`) — the spec itself has the gap.
- **Existing test**: `tests/users/owner-rail.test.ts:54-79` proves only subscription/support_access; `:62-70` shows an
  Admin can copy the Owner role (201). No test for domains/organization.
- **Minimal fix**: add `organization` (write) and `domains` (write) to the Owner-only set (make the list action-aware or
  add the two resources); amend §6 rule 26; notify Owners when a custom domain becomes active.
- **Regression test**: Admin copying the Owner role carries no `domains:write`/`organization:write`; `PUT
  /roles/:admin/permissions` with `domains:write` → 400 `owner_only_grant`; a pre-existing such grant is ignored.
- **Owner**: backend (permissions) + spec owner · **Blocks production**: pilot-only

### C2-02 — Login CSRF: session-issuing routes accept cross-site HTML form posts
- **Severity** P2 · **Class** CONFIRMED BUG (incomplete A1-3 fix) · **Confidence** medium (code path traced; browser
  cookie-setting on a top-level cross-site POST not executed — RFC 6265bis allows SameSite cookies on top-level
  navigations)
- **Impact**: an attacker page (top-level form post, e.g. in a popup) can plant the attacker's `clinic_rt` cookie in a
  staff member's browser, replacing theirs. The clinic app then restores the attacker's session silently. With a free
  self-service trial clinic named like the victim's, staff can be led to enter real patient data into the
  attacker's tenant.
- **Failure scenario**: attacker requests a reset link for a non-MFA staff account in their own clinic (or signs in to
  get a challenge token and computes the TOTP), then auto-submits a form `application/x-www-form-urlencoded` to
  `https://<app>/api/v1/auth/reset-password` (`token`, `newPassword`) or `/api/v1/auth/factor/verify`
  (`challenge_token`, `code`). The global urlencoded parser fills `req.body`; no JSON/same-site check; the controller
  sets the cookie.
- **Evidence**: `src/app.ts:120` (global `express.urlencoded`); `src/modules/auth/auth.routes.ts:45` (reset: limit +
  validator only) vs `:41,56` (`requireJsonBody` only on login/choose); `src/modules/mfa/mfa.routes.ts:16-18`;
  `src/modules/auth/auth.controller.ts:82-88,146-153` (`setSessionCookie`); `src/modules/mfa/mfa.controller.ts:29`;
  `src/modules/auth/auth.validator.ts:20-23`; `src/middleware/security.middleware.ts:66-67`.
- **Requirement**: §6 rules 14–15 (cookie session + cross-site protection, `docs/mvp-specification-v1.md` §6); audit A1-3.
- **Existing test**: `tests/security/cross-site-limits.test.ts:27` covers `/auth/login` only. None for reset/factor.
- **Minimal fix**: `requireJsonBody` (and `requireSameSiteRequest`) on every route that can set the session cookie:
  `/auth/reset-password`, `/auth/factor/verify|setup|confirm` (platform twins too, lower risk behind the address list).
- **Regression test**: form-encoded POST to each route → 415, no `Set-Cookie`, no token consumed.
- **Owner**: backend auth · **Blocks production**: pilot-only

### C2-03 — Cross-tenant interference through invited memberships of an existing person (rule 32 bypass + recovery DoS)
- **Severity** P2 · **Class** CONFIRMED BUG · **Confidence** high (static)
- **Impact**: any clinic Admin — including a self-signed-up trial clinic — who knows an e-mail can (1) attach that
  existing person as an **active** member without their acceptance, (2) make the person's real clinic unable to reset
  the person's factor, e-mail or password (every membership row counts, including invited/inactive), (3) block another
  clinic's pending invitation: the victim must then "prove" a random password nobody knows and forgot-password sends
  nothing (no openable membership). Soft delete keeps the row, so only platform intervention undoes it. The inviting
  clinic also sees the person's factor-enrolment date in its staff list.
- **Failure scenario**: clinic Y invites `a@x` (new person → identity created by the trigger with a random password).
  Clinic X invites `a@x` too (linked to the same identity). The person opens Y's link: `hasOtherMembership` = true →
  `provePassword` fails. Or X sets its pending row `status:'active'` via `PUT /users/:id`.
- **Evidence**: `src/modules/user/user.service.ts:155-179` (invite links an existing identity), `:194-214`
  (`existingAccount` → `provePassword`), `:265-267,280` (status `active` allowed for an invited row — "activated by
  hand"); `src/modules/user/user.constants.ts:6` (`active` settable); `src/modules/identity/identity.repository.ts:48`
  (`countMemberships` counts all rows); `identity.service.ts:70`; `mfa.service.ts:203`; `user.service.ts:255`;
  `auth.service.ts:558-565` (forgot-password needs an openable membership); `user.repository.ts:19-22` (identity
  `mfa_enrolled_at` shown).
- **Requirement**: §6 rules 31–32 (`docs/mvp-specification-v1.md:1010-1019`: pending membership "becomes active when
  the person accepts").
- **Existing test**: `tests/identity/identity.test.ts:191-214` (happy paths); none for these cases.
- **Minimal fix**: refuse a manual `invited → active` for a row whose identity pre-existed (only acceptance activates);
  count only memberships that were ever accepted in `hasOtherMembership`/`membershipCount`; treat an identity whose
  memberships are all invited as a new person (choose-password path); do not expose another clinic's factor state.
- **Regression test**: two clinics invite the same new e-mail → the first accept sets the password; manual activation
  of a known person's invited row → 409; the real clinic can still reset the factor while the other row is invited.
- **Owner**: backend identity/users · **Blocks production**: pilot-only

### C2-04 — Waiting-hall screen runs an ordinary full staff session on a public display
- **Severity** P2 · **Class** COMPLIANCE QUESTION · **Confidence** high
- **Impact**: the TV in the waiting room holds a normal 7-day, self-renewing staff session with every grant of that
  account (every system role has patients:read). Anyone who reaches the display's keyboard/browser (or the device is
  stolen) reaches patient records. The feed itself is safe (no patient fields).
- **Evidence**: spec §8 rule 26 (`docs/mvp-specification-v1.md:1653-1657`, "signed in with Appointments Read");
  `client/src/App.tsx:146`; `client/src/pages/WaitingDisplay.tsx:52` (5-s polling keeps it alive);
  `src/modules/appointment/appointment.calls.ts:21-39`; `src/config/permissions.ts:58-62`.
- **Endpoint**: `GET /api/v1/appointments/calls`, client `/waiting-display`.
- **Existing test**: `client/src/test/pages/WaitingDisplay.test.tsx` (UI only).
- **Minimal fix**: a display credential limited to the calls feed (a `display` role with only a dedicated
  `appointments:calls` grant, or a per-branch device token), no refresh beyond the device; document the operational
  rule until then (a dedicated low-privilege account).
- **Regression test**: the display credential gets 403 on `/patients`, `/appointments`, `/encounters`.
- **Owner**: product + backend · **Blocks production**: pilot-only

### C2-05 — No idle or absolute session timeout in the clinic realm
- **Severity** P2 · **Class** COMPLIANCE QUESTION · **Confidence** high
- **Impact**: a reception or chair-side PC left open stays signed in indefinitely: each rotation stores a fresh 7-day
  refresh token and the client refreshes proactively. Only the platform realm has an idle timeout. Health-record rules
  (HIPAA §164.312(a)(2)(iii) automatic logoff; Saudi NCA ECC / PDPL session controls) generally expect one.
- **Evidence**: `src/modules/auth/auth.repository.ts:30-38` (new 7-day TTL each rotation); `auth.service.ts:477-486`;
  `client/src/api/client.ts:155-164` (proactive timer); spec defines idle only for platform (§25 P1).
- **Existing test**: none.
- **Minimal fix**: a per-session idle marker (as the platform's, `platform-auth.repository.ts:42-46,95-99`) refreshed
  only by real API activity, plus an absolute lifetime; clinic setting for the idle minutes.
- **Regression test**: refresh after N idle minutes → 401; requests keep it alive; absolute cap enforced.
- **Owner**: product/spec + backend · **Blocks production**: pilot-only

### C2-06 — Remaining check-then-increment password checks (AUD-22 pattern on other paths)
- **Severity** P3 · **Class** CONFIRMED BUG · **Confidence** high
- **Impact**: someone holding a stolen access token can send a parallel burst of current-password guesses to
  `change-password` / `sign-in-email`; all pass the lock check before failures are counted, and these routes have no
  per-address bucket. Platform login has the same shape (known residual, behind the address list); platform
  change-password counts no failures at all (step-up gated).
- **Evidence**: `src/modules/auth/auth.service.ts:711-720`; `src/modules/user/user.service.ts:305`;
  `src/modules/platform-auth/platform-auth.service.ts:132-133,318-322`; residual listed in
  `docs/audits/2026-10-19-project-audit.md:310`.
- **Existing test**: `tests/auth/attempt-burst.test.ts:34-59` covers sign-in and factor only.
- **Minimal fix**: take the attempt slot before bcrypt in `assertCurrentPassword` and platform `login`; count failures
  in platform `changePassword`.
- **Regression test**: a 20-request parallel burst checks at most `LOGIN_MAX_FAILURES` passwords.
- **Owner**: backend auth · **Blocks production**: no

### C2-07 — Account enumeration paths remain
- **Severity** P3 · **Class** COMPLIANCE QUESTION · **Confidence** high
- **Impact**: (a) anonymous: 6 wrong passwords on an e-mail → 423 `account_locked` only if the identity exists
  (unknown e-mails never lock), within the 20-per-15-min address limit; the same allows targeted 15-min lock-outs of
  any known staff account. (b) any clinic Admin (self-signup is open) learns whether an e-mail is staff anywhere on the
  platform (409 `identity_exists`, mandated by rule 32). (c) forgot-password returns early for unknown e-mails (small
  timing gap; 3/h per e-mail limit mitigates).
- **Evidence**: `auth.service.ts:239-262` (unknown path never locks), `:558-565`; `user.service.ts:107,261`;
  `config/env.ts:120-121,189`.
- **Existing test**: `tests/auth/email-case.test.ts:70` (bcrypt round on unknown e-mail only).
- **Minimal fix**: keep a lock-out counter for unknown e-mails too (keyed by e-mail hash); return the same neutral answer
  for `identity_exists` as for a fresh invite (send the "sign in to accept" mail without telling the inviter).
- **Owner**: backend + spec · **Blocks production**: no

### C2-08 — Support-session deny list not extended for 034–035 routes
- **Severity** P3 · **Class** DEFENSE-IN-DEPTH · **Confidence** high
- **Impact**: not in the deny list: `/tenant-exports`, `/tenant-deletion`, `/domains`, `/organization/address`,
  `/data-requests` writes, `GET /auth/memberships`. Today Owner-only actions are unreachable (full mode never targets an
  Owner; Owner-only grants enforced), but a full session acting as an Admin can write the PDPL register, and — through
  C2-01 — domain/address changes. A read-only session shows the person's other clinics.
- **Evidence**: `src/config/support-session.ts:16-35`; `support-session.service.ts:159-161`.
- **Existing test**: `tests/support-sessions/read-only.test.ts` (replays the list; does not cover these paths).
- **Minimal fix**: add the 034/035 paths (all methods for tenant-exports, tenant-deletion, domains, address; writes for
  data-requests) and `/auth/memberships`.
- **Owner**: backend · **Blocks production**: no

### C2-09 — Cross-host refresh consumes the token before the host check; same-site guard accepts any tenant origin; credentialed CORS for custom domains
- **Severity** P3 · **Class** DEFENSE-IN-DEPTH · **Confidence** medium
- **Impact**: the refresh/logout guard accepts *any* live clinic origin, not the request's own host, and credentialed
  CORS allows any active custom-domain origin (whose DNS the clinic controls). The cookie is host-only and
  `SameSite=Strict`, and API calls use bearer tokens, so no data read was found. But JS running on a same-site tenant
  origin (an XSS on a sibling subdomain) can call `/auth/refresh` on another host: the token is consumed first, then
  `wrong_host` is thrown, and the victim's next refresh triggers reuse detection, ending all their sessions;
  `/auth/logout {all:true}` has no host check at all.
- **Evidence**: `auth.service.ts:477-486` (consume, then `assertRightHost`), `:547-555` (logout); `security.middleware.ts:25-32,53-59,116-127`;
  `shared/tenant-hosts.ts:77-86`.
- **Minimal fix**: require `Origin` to equal the request host's own origin on refresh/logout/switch; peek before
  consuming on refresh; drop credentials from CORS for custom-domain origins (the SPA is same-origin).
- **Owner**: backend · **Blocks production**: no

### C2-10 — Refresh grace window outlives a revocation
- **Severity** P3 · **Class** DEFENSE-IN-DEPTH · **Confidence** medium
- **Impact**: `revokeUser` deletes live refresh tokens and sets revoked-before, but not the 20-s grace records. A stolen
  token presented within 20 s of the legitimate rotation still gets a fresh access token (15 min) after a password
  change or reset. Each grace answer also stores an orphan refresh token.
- **Evidence**: `auth.repository.ts:46-52,91-96,103-104`; `auth.service.ts:488-496,106-126`.
- **Minimal fix**: store the grace record's time and refuse it when `revoked-before` is later; skip `saveRefreshToken`
  on the grace path.
- **Owner**: backend · **Blocks production**: no

### C2-11 — Mandatory second factor keyed on role slugs, not privileges
- **Severity** P3 · **Class** COMPLIANCE QUESTION · **Confidence** high
- **Impact**: a custom role with Owner/Admin-equivalent grants (users:write, roles:write — e.g. copied from the Owner
  role, as `owner-rail.test.ts:62-70` shows an Admin may) is not required to use MFA.
- **Evidence**: `src/modules/mfa/mfa.service.ts:33,43-48`; spec §6 rule 22.
- **Minimal fix**: require a factor when the effective grants include users:write, roles:write, organization:write,
  domains:write or any Owner-only grant.
- **Owner**: spec + backend · **Blocks production**: no

### C2-12 — `POST /auth/support-session/end` answers 500 for an ordinary token
- **Severity** P3 · **Class** CONFIRMED BUG (robustness) · **Confidence** medium-high (not executed)
- **Impact**: any signed-in user gets 500 + an error-tracking event (noise, alert fatigue).
- **Evidence**: `src/modules/support-session/support-session.controller.ts:54-58` (passes `undefined`);
  `support-session.repository.ts:17` (`findUnique({where:{id}})` → `PrismaClientValidationError`);
  `src/middleware/error.middleware.ts:46,77-88` (only known request errors are mapped).
- **Minimal fix**: 403/404 when `req.supportSession` is absent.
- **Regression test**: ordinary token → 403/404, no 500.
- **Owner**: backend · **Blocks production**: no

### C2-13 — Clinic tokens carry no audience/issuer
- **Severity** P3 · **Class** DEFENSE-IN-DEPTH (known residual "clinic JWT audience") · **Confidence** high
- **Evidence**: `auth.service.ts:102-103`; `auth.middleware.ts:54-59`; `audit.middleware.ts:17-25`. Separation relies on
  distinct secrets, enforced in production (`env.ts:322-326,383-385`); the non-production platform secret is derived
  from `JWT_SECRET` (`platform-auth.constants.ts:12`).
- **Minimal fix**: sign with `audience:'clinic'`, `issuer`, and verify both.
- **Owner**: backend · **Blocks production**: no

### C2-14 — Clinic factor reset does not end the member's sessions
- **Severity** P3 · **Class** DEFENSE-IN-DEPTH · **Confidence** high
- **Evidence**: `mfa.service.ts:197-205,225-237` (no `revokeUser`), unlike the platform identity reset
  (`platform-support.service.ts:44-50`).
- **Minimal fix**: `revokeUser(user.id)` in `clearAndTell`.
- **Owner**: backend · **Blocks production**: no

### C2-15 — Console temporary Owner password lets the operator act first
- **Severity** P3 · **Class** COMPLIANCE QUESTION · **Confidence** high
- **Impact**: the operator who typed the temporary password (v1.39, P61) can complete the first-time password step and
  enrol their own factor before the Owner does.
- **Evidence**: `src/modules/platform-tenant/platform-tenant.service.ts:485`; `auth.service.ts:280,288-298`;
  `tests/platform/first-password.test.ts:45-97`.
- **Minimal fix**: prefer the e-mailed set-password link; or require the Owner's e-mail confirmation before the
  first-time password works; alert the Owner when the first sign-in happens.
- **Owner**: product · **Blocks production**: no

### C2-16 — DOC MISMATCH: who resets a shared factor; hand-over bucket comment
- **Severity** P3 · **Class** DOC MISMATCH · **Confidence** high
- §6 rule 31 says the *platform owner* resets a shared factor (`docs/mvp-specification-v1.md:1013-1015`); code grants
  `staff:factor_reset` to `platform_support` too (`src/modules/platform-support/platform-support.routes.ts:19-21`;
  fixture `tests/platform/routes.fixture.ts` CONTRACT `'staff:factor_reset': ['platform_owner','platform_support']`).
  Rule 22 says owners and support. Decide one and align.
- `auth.routes.ts:51-52` says the hand-over is "counted against the sign-in bucket"; it uses its own `handoff` bucket
  (`:33`).

### C2-17 — Missing verification: no route-walk for permission guards; no dermatology module-gate test
- **Severity** P3 · **Class** MISSING VERIFICATION · **Confidence** high
- `tests/architecture/auth-matrix.test.ts:418-458` walks every route but only checks 401 for anonymous calls;
  `tests/rbac/matrix.test.ts:86` is a hand-kept list (268 entries). A new authenticated route with no permission
  guard fails no test. Add a walk that requires each authenticated route to be in the RBAC list or in an explicit
  self-service allow-list (the "none" rows of section b).
- Module gating is generic and tested for perio/dental/insurance/intake (`tests/entitlements/routes.test.ts:110-130`),
  but no test proves a `derm_chart` write answers `module_not_entitled` for a clinic without dermatology (only the
  payload, `:78`).

### C2-18 — `clinic_app` role keeps full DML on platform tables
- **Severity** P3 · **Class** DEFENSE-IN-DEPTH (known residual) · **Confidence** high
- `server/prisma/roles.sql:32,36` grant all tables; only `identities` is revoked (`:41`). Platform repositories use the
  bypass client (`platform-admin.repository.ts` imports `config/db-bypass`), so this matters only for an injection in
  the clinic app (none found: raw SQL rules in `tests/architecture/security.test.ts`). Revoke `platform_*` tables from
  `clinic_app` except those the clinic side must read.

---

## (d) Historical adjudication

| Item | Status | Fix (file:line) | Test (file:line) |
|---|---|---|---|
| AUD-01 clinic audit skipped by URL case | FIXED IN CODE + TEST EXISTS (not executed) — no regression: every router added in 034–041 uses `caseSensitive: true` | `src/app.ts:90`; all `Router({ caseSensitive: true })` | `tests/architecture/routing.test.ts:19-36`; `tests/security/route-case.test.ts:30-48` |
| AUD-02 platform audit skipped by URL case | FIXED IN CODE + TEST EXISTS | `src/platform.router.ts:29`; `platform-audit.registry.ts` `matchRule`; `platform-audit.middleware.ts:24-27` | `tests/security/route-case.test.ts:43`; `tests/platform/audit.test.ts:32` |
| AUD-03 support deny list bypass by case | FIXED IN CODE + TEST EXISTS; list not extended for 034/035 (C2-08) | routing as above; `src/middleware/support-session.middleware.ts:8-11` | `tests/support-sessions/read-only.test.ts` (list replay ~`:324`); `tests/security/route-case.test.ts` |
| AUD-04 e-mail case | FIXED IN CODE + TEST EXISTS | `src/modules/identity/identity.repository.ts:28`; `user.repository.ts:45-46`; `platform-admin.repository.ts:15-16` | `tests/auth/email-case.test.ts:24-64` |
| AUD-05 enumeration by timing | FIXED IN CODE + TEST EXISTS (residual enumeration via lock-out — C2-07) | `auth.service.ts:34,241,575`; `platform-auth.service.ts:115,128` | `tests/auth/email-case.test.ts:70` |
| AUD-06 platform API on clinic host | FIXED IN CODE + TEST EXISTS | `deploy/Caddyfile:95-112`; API address gate `platform.router.ts:31` | `tests/architecture/caddy-platform.test.ts:43-50` |
| AUD-18 Admin → Owner takeover via account fields | FIXED IN CODE + TEST EXISTS | `user.service.ts:248,330`; `mfa.service.ts:202`; `permission.service.ts:108-113`; `mfa.controller.ts:48` | `tests/users/owner-rail.test.ts:33-44` |
| AUD-19 Owner-only grants assignable | FIXED for the spec-listed grants + TEST EXISTS; **OPEN gap** for `domains:write`/`organization:write` (C2-01) | `role.service.ts:15-19,59-62`; `permission.service.ts:52`; `config/permissions.ts:199` | `tests/users/owner-rail.test.ts:54-79` |
| AUD-21 malformed `%`-escape crash | FIXED IN CODE + TEST EXISTS | `shared/cookies.ts:36-41`; `platform-audit.registry.ts` `decodeSegment`; `platform-audit.middleware.ts:38-43`; `error.middleware.ts:60` | `tests/platform/malformed-path.test.ts:15-35` |
| AUD-22 check-then-increment lock-out | FIXED for clinic sign-in, per-address slot and second factor + TEST EXISTS; **OPEN** residual on current-password checks and platform login (C2-06) | `auth.service.ts:224-276`; `mfa.service.ts:144-163`; `rate-limit.middleware.ts` `takeSlot`; `shared/rate-limit.ts:33-40` | `tests/auth/attempt-burst.test.ts:34-59` |
| A1-3 form sign-in / limiter order | FIXED for `/auth/login`, `/auth/choose`, refresh order + TEST EXISTS; **OPEN** for other cookie-setting routes (C2-02) | `auth.routes.ts:41-42,56` | `tests/security/cross-site-limits.test.ts:27,36` |
| A11a-1 console idle timeout | FIXED IN CODE + TEST EXISTS | `platform-auth.repository.ts:42-46`; `platform-auth.service.ts:278-279` | `tests/platform/auth.test.ts:215-246` |
| A3-3 / A6-01 hub read not audited | FIXED IN CODE + TEST EXISTS (038 added `skin`) | `src/modules/audit/audit.registry.ts:76-78` | `tests/hub/continuity.test.ts:66` |
| P3 invitation read-then-delete | FIXED IN CODE + TEST EXISTS (`peekInvitation` used only before proving an existing password, by design) | `user.invitation.ts:38-42`; `user.service.ts:210` | `tests/invitations/accept-race.test.ts:22` |
| Residual "change-password ignores the lock-out" (audit line 310) | FIXED (counts and locks) but not slot-before-check (C2-06) | `auth.service.ts:711-720` | none |

---

## (e) Checks

| Check | Result | Evidence |
|---|---|---|
| JWT algorithm pinned on every verify | PASS (static) | `auth.middleware.ts:54`; `audit.middleware.ts:20`; `platform-auth.service.ts:75` |
| Clinic token audience/issuer | FAIL (DiD) | C2-13 |
| Platform token audience + issuer + separate secret | PASS (static) | `platform-auth.service.ts:63-81`; `env.ts:322-326,383-385` |
| Access TTL 15 min / platform 10 min | PASS (static) | `env.ts:116`; `platform-auth.constants.ts:14` |
| Refresh cookie HttpOnly/Secure/SameSite=Strict/path-scoped/host-only | PASS (static) | `shared/cookies.ts:24-25,56-61`; `env.ts:374-376` |
| Refresh rotation atomic + grace + reuse detection | PASS (static); grace survives revocation (C2-10) | `auth.repository.ts:46-64`; `auth.service.ts:477-506` |
| Revoked-before checked in authenticate, fail closed on Redis error | PASS (static) | `auth.middleware.ts:61-69` |
| Revocation on deactivate / delete / password / tenant cancel / deletion | PASS (static) | section (a) |
| Revocation on clinic factor reset | FAIL (DiD) | C2-14 |
| Clinic idle / absolute session timeout | FAIL (compliance) | C2-05 |
| Chooser token single-use, 5 min, bound to identity and list | PASS (static) | `auth.choose.ts:19-32`; `auth.service.ts:321-324` |
| Switch re-checks membership status, tenant status and factor; refused for support | PASS (static) | `auth.service.ts:349-361` |
| Reset token hashed, single-use, expiring, revokes sessions | PASS (static) | `auth.repository.ts:141-144`; `auth.service.ts:621-634` |
| Invitation token single-use (GETDEL), 72 h | PASS (static) | `user.invitation.ts:12-42` |
| Invitation of a known e-mail cannot be activated without acceptance | FAIL | C2-03 |
| Lock-out slot before check (sign-in, factor) | PASS (static) | `auth.service.ts:224-276`; `mfa.service.ts:144-163` |
| Lock-out slot before check (current password, platform login) | FAIL (P3) | C2-06 |
| Unknown e-mail costs a bcrypt round | PASS (static) | `auth.service.ts:241`; `platform-auth.service.ts:128` |
| TOTP window ±1 and replay protection | PASS (static) | `shared/totp.ts:11,70-73`; `identity.repository.ts:85-92`; `platform-auth.service.ts:251-262` |
| Recovery codes hashed, single-use (CAS) | PASS (static) | `mfa.service.ts:130-140`; `identity.repository.ts:94-95` |
| MFA mandatory for Owner/Admin in production | PASS (static) — slug-based (C2-11) | `env.ts:257`; `mfa.service.ts:33-48` |
| Owner factor reset only by Owner; shared factor refused | PASS (static) | `mfa.service.ts:197-205` |
| Sealed TOTP secret with per-identity AAD | PASS (static) | `mfa.service.ts:35,120,182` |
| Sign-in JSON only | PASS for `/login`, `/choose`; FAIL for reset/factor (C2-02) | `auth.routes.ts:41,45,56`; `mfa.routes.ts:16-18` |
| Refresh/logout/handoff/switch same-site guarded | PASS (static); accepts any tenant origin (C2-09) | `auth.routes.ts:42-43,53,58`; `security.middleware.ts:53-59` |
| No cookie-authenticated state change outside `/api/v1/auth*` | PASS (static) | only cookie readers: `auth.controller.ts:72,98,117`; platform auth controller |
| Custom domain cannot obtain another tenant's cookie | PASS (static) — host-only + Strict | `shared/cookies.ts:56-67` |
| Platform API unreachable on clinic host | PASS (static) | `deploy/Caddyfile:95-112`; `platform.router.ts:31` |
| Platform allowed-address list required in production; IP via trust proxy only | PASS (static) | `env.ts:183,389-391`; `request-meta.ts:143`; `allowed-address.middleware.ts:28-35` |
| Step-up on risky platform actions (5 min) | PASS (static) | route files in section (b); `step-up.middleware.ts`; `platform-auth.constants.ts:18` |
| Platform idle timeout not re-armed by refresh | PASS (static) | `platform-auth.service.ts:278-279` |
| Passkey challenge single-use, origin/RP ID pinned, UV required | PASS (static); counter regression accepted by design | `platform-auth.passkey.ts:29-30,79-154` |
| Platform routes fixture complete vs routers | PASS (static) | section (b); `tests/platform/matrix.test.ts:33-86` |
| Every router case-sensitive | PASS (static) | grep of `Router(` |
| Support session: Owner consent for full, never an Owner target in full, expiry, revocation, both audit logs | PASS (static) | `support-session.service.ts:153-184,212-331`; `audit.middleware.ts:39-95` |
| Support session cannot reach exports/MFA/identity writes | PASS (static) for listed routes; 034/035 gaps (C2-08) | `config/support-session.ts:16-41`; `auth.service.ts:349` |
| Tenant status enforced on sign-in, refresh, every request; deleted blocks all | PASS (static) | `auth.service.ts:422-437,483,493`; `tenant-status.middleware.ts:26-38` |
| Specialty module gate server-side (one route each) | PASS (static): `/patients/:id/perio-exams` (perio), `/patients/:id/dental-chart` (dental), `/perio-analytics/calibration` (research), `/derm-lesions/:id` (derm) via `requirePermission` → `permission.service.ts:60-84` | `tests/entitlements/routes.test.ts:87-130` (derm untested — C2-17) |
| Scopes applied in services (spot check) | PASS (static): encounters `encounter.service.ts:123-132`; invoices `invoice.service.ts:920-960`; reports `report.service.ts:116-151`; appointments calls `appointment.calls.ts:26`; documents privacy `document.repository.ts:18` | — |
| Every authenticated clinic route has a permission guard or is a documented self-service route | PASS (static) per section (b); no automated check (C2-17) | — |
| Hall display least privilege | FAIL (compliance) | C2-04 |

---

## (f) Tests the main agent should execute

Priority order (server Jest, one process per folder/file):

1. `tests/architecture/auth-matrix.test.ts`, `tests/architecture/routing.test.ts`, `tests/architecture/caddy-platform.test.ts`, `tests/architecture/security.test.ts`, `tests/architecture/bypass-usage.test.ts`
2. `tests/security/route-case.test.ts`, `tests/security/cross-site-limits.test.ts`, `tests/security/headers-cors.test.ts`, `tests/security/client-ip.test.ts`
3. `tests/auth/attempt-burst.test.ts`, `tests/auth/lockout.test.ts`, `tests/auth/email-case.test.ts`, `tests/auth/refresh.test.ts`, `tests/auth/rotation-grace.test.ts`, `tests/auth/revocation.test.ts`, `tests/auth/cookie-session.test.ts`, `tests/auth/reset.test.ts`, `tests/auth/change-password.test.ts`, `tests/auth/hashed-tokens.test.ts`, `tests/auth/rate-limits.test.ts`
4. `tests/users/owner-rail.test.ts`, `tests/identity/identity.test.ts`, `tests/invitations/accept-race.test.ts`, `tests/mfa/*`
5. `tests/rbac/matrix.test.ts`, `tests/rbac/middleware.test.ts`, `tests/rbac/role-permissions.test.ts`, `tests/rbac/user-roles.test.ts`
6. `tests/support-sessions/read-only.test.ts`, `tests/support-sessions/full.test.ts`, `tests/support-sessions/state.test.ts`
7. `tests/platform/matrix.test.ts`, `tests/platform/audit.test.ts`, `tests/platform/auth.test.ts`, `tests/platform/allowed-address.test.ts`, `tests/platform/realms.test.ts`, `tests/platform/malformed-path.test.ts`, `tests/platform/first-password.test.ts`, `tests/passkeys/*`
8. `tests/tenant-status/*`, `tests/entitlements/routes.test.ts`, `tests/hub/continuity.test.ts`, `tests/domains/custom-domains.test.ts`, `tests/domains/address-handoff.test.ts`, `tests/tenant-export/export.test.ts`
9. Client: `client/src/test/pages/WaitingDisplay.test.tsx`

New tests worth writing (none exist): form-encoded POST to `/auth/reset-password` and `/auth/factor/verify` → 415
(C2-02); Admin self-grant of `domains:write` refused (C2-01); two clinics inviting the same new e-mail, and manual
activation of a known person's invited row (C2-03); parallel current-password burst (C2-06); ordinary token on
`/auth/support-session/end` (C2-12); derm write with the module off (C2-17).
