# Feature Specification: Complete Authentication Flow

**Feature Branch**: `005-auth-refresh-tokens`

**Created**: 2026-09-21

**Status**: Ready for planning

**Input**: User description: "Complete the authentication flow — implements Spec §6 Authentication Flow (15-minute access token + 7-day refresh token stored in Redis), business rules 7 (password complexity) and 8 (lock account for 15 minutes after 5 failed logins), and the endpoints POST /api/v1/auth/refresh, /logout, /forgot-password, /reset-password; covers phases.md Phase 1 "Authentication logic (JWT)" ⚠ (access token only, no refresh token / Redis storage). Client: silent token refresh in the axios interceptor, logout everywhere, forgot/reset password pages."

**Spec sections implemented**: §6 Authentication Flow, business rules 7–8, endpoints `POST /auth/refresh`, `/logout`, `/forgot-password`, `/reset-password`; §2 Redis "session management"; App. B `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `SMTP_*`, `EMAIL_FROM`.

**phases.md items covered**: Phase 1 "Authentication logic (JWT)" ⚠, "Login / Auth pages" ⚠ (forgot/reset pages).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Staff stay signed in safely (Priority: P1)

A receptionist signs in once in the morning and works all day. Their access token is short-lived (15 minutes) so a leaked token is worthless quickly, but the application renews it silently with a refresh token, so they never see a login screen mid-task. When they sign out, their refresh token is revoked immediately; "sign out everywhere" revokes every device.

**Why this priority**: the §6 flow is the security baseline; short tokens without silent refresh would make the product unusable, long tokens without revocation would make it unsafe.

**Independent Test**: sign in, wait for (or force) access-token expiry, perform an action — it succeeds without a new login; sign out — the refresh token no longer works.

**Acceptance Scenarios**:

1. **Given** valid credentials, **When** signing in, **Then** the response carries an access token (15 min) and a refresh token (7 days) stored server-side.
2. **Given** a valid refresh token, **When** `POST /auth/refresh`, **Then** a new access token **and a new refresh token** are returned and the old refresh token is invalid from then on (rotation).
3. **Given** a refresh token that was already used, revoked or expired, **When** refreshing, **Then** 401.
4. **Given** a signed-in user, **When** `POST /auth/logout` with their refresh token, **Then** that token is revoked; **When** with `all: true`, **Then** every refresh token of the user is revoked.
5. **Given** the client receives 401 on an API call, **When** it holds a refresh token, **Then** it refreshes once, retries the call transparently, and stores the new pair; if the refresh fails it clears the session and shows the login page.
6. **Given** a user is deactivated, **When** they refresh, **Then** 401 (refresh checks the account is still active).

---

### User Story 2 - Brute force is throttled (Priority: P1)

After five wrong passwords in a row for an account, further sign-in attempts are refused for 15 minutes — even with the right password — and the response says so. A successful sign-in resets the counter.

**Independent Test**: fail five logins, then the correct password → 423 "account locked"; after the lock expires → 200.

**Acceptance Scenarios**:

1. **Given** 4 failures, **When** the 5th fails, **Then** the account is locked for 15 minutes.
2. **Given** a locked account, **When** the correct password is used, **Then** 423 with a localised message stating the remaining minutes.
3. **Given** 3 failures then a success, **When** the user fails twice more later, **Then** no lock (the counter reset on success).
4. **Given** an unknown email, **When** failing repeatedly, **Then** the response stays 401 "invalid credentials" (no enumeration) and no lock state is exposed.

---

### User Story 3 - Forgotten passwords are recovered by email (Priority: P2)

A user who forgot their password enters their email; if an account exists an email with a one-hour reset link is sent (the response is identical either way). Following the link, they choose a new password meeting rule 7; every existing session of theirs is signed out.

**Independent Test**: request a reset for a known email, take the token from the outgoing mail, reset the password, sign in with it; the old refresh tokens are dead; the same reset token cannot be used twice.

**Acceptance Scenarios**:

1. **Given** any email address, **When** `POST /auth/forgot-password`, **Then** 200 with the same message whether or not the account exists.
2. **Given** an existing active account, **Then** one email is sent containing a link with a single-use token valid 60 minutes.
3. **Given** a valid token and a strong password, **When** `POST /auth/reset-password`, **Then** 200, the new password works, the token is consumed and all refresh tokens of the user are revoked.
4. **Given** an expired/used/unknown token, **Then** 400 "reset link is invalid or expired".
5. **Given** a weak password, **Then** 400 with the existing password-complexity field error.
6. **Given** the client, **Then** *Forgot password?* on the login page leads to a page asking for the email; the link in the email opens the reset page with the token pre-filled.

---

### Edge Cases

- **Concurrent refreshes** (two tabs): the client single-flights refreshes; the server treats a second use of the same refresh token as invalid (401) — the losing tab retries with the new pair stored by the winner.
- **Redis unavailable**: login still issues an access token but refresh tokens cannot be stored → login answers 503 "service unavailable" rather than issuing a session it cannot revoke; the app already refuses to boot without Redis (004).
- **Email not configured** (no SMTP): the mailer logs the message at `warn` level with the link so a developer can complete the flow; the API behaviour is unchanged.
  > **Amended 2026-11-06 (DOC-02):** Contradicted since 029 FR-015 (after the 2026-10-18 leak): with no SMTP the mailer logs only the event `mail.not_configured` with the template `kind` and the text length, never the link or address (`server/src/shared/mailer.ts:96`). Configure `SMTP_HOST` at a local SMTP sink to finish a reset by hand; tests read the in-memory outbox.
- **Reset for inactive account**: no email is sent; response unchanged.
- **Logout without refresh token**: 200 (idempotent) — the access token simply expires.
- **Clock skew**: token lifetimes are enforced by Redis TTL (refresh/reset) and JWT `exp` (access).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Login MUST return `token` (JWT, `JWT_EXPIRES_IN`, default 15m), `refresh_token` (opaque, random ≥ 256 bits), `expires_in` (seconds) and the user payload; the refresh token MUST be stored in Redis with TTL `JWT_REFRESH_EXPIRES_IN` (default 7d) bound to the user, and indexed per user for revocation.
- **FR-002**: `POST /auth/refresh` MUST accept `{ refresh_token }`, verify it is live and its user active, rotate it (old invalidated, new issued) and return a new pair; failures answer 401 `errors.invalid_refresh_token`.
  > **Amended 2026-11-06 (DOC-02):** FR-001, FR-002 and FR-008 describe the 005 transport (refresh token in the body, stored by the client) and were superseded by 026 R1-R3. Today the refresh token is never in a response body or browser storage: `auth.controller.ts:45` sets it in the HttpOnly `clinic_rt` cookie (`setSessionCookie`), `refresh` reads it from the cookie (`auth.controller.ts:99`), `POST /auth/refresh` and `/auth/logout` require an allowed Origin and `X-Requested-With: clinic-web` plus a rate limit (`auth.routes.ts:29,42-43`), and rotation has a 20 s grace window with reuse detection that revokes every session (`auth.constants.ts:12-16`). The client keeps the access token in a module variable only and erases the old `token` / `refresh_token` / `user` keys (`client/src/api/client.ts:67-77`).
- **FR-003**: `POST /auth/logout` (authenticated) MUST revoke the given refresh token, or all of the user's tokens when `all: true`; it is idempotent (200 even if nothing was revoked).
- **FR-004**: Failed logins for an existing account MUST be counted per account in Redis (window 15 min); on the 5th consecutive failure the account is locked for `LOGIN_LOCK_MINUTES` (default 15); a locked account answers 423 `errors.account_locked` (with remaining minutes) even for correct credentials; a successful login resets the counter. Unknown emails never reveal state (401).
- **FR-005**: `POST /auth/forgot-password` MUST always answer 200 `messages.forgot_password_sent`; for an active account it MUST create a single-use reset token (TTL 60 min, Redis) and send an email containing `CLIENT_URL/reset-password?token=…`.
- **FR-006**: `POST /auth/reset-password` MUST validate `{ token, newPassword }` (rule 7), set the password, consume the token and revoke every refresh token of the user; invalid tokens answer 400 `errors.invalid_reset_token`.
- **FR-007**: Email MUST go through a mailer abstraction: SMTP (`SMTP_HOST/PORT/USER/PASSWORD`, `EMAIL_FROM`) when configured, otherwise a logging transport; tests read sent mail from an in-memory outbox.
- **FR-008**: The client MUST persist `refresh_token` with the session, refresh once on 401 (single-flight), retry the original request, replace the stored pair, and on refresh failure clear the session and route to `/login`; `/auth/*` calls are never retried.
- **FR-009**: The client MUST offer `/forgot-password` and `/reset-password` pages (auth ticket layout), a *Forgot password?* link on the login page, and *Sign out* that calls the API before clearing the session.
- **FR-010**: Login/logout keep producing audit entries (004); refresh does not (no state change of a business entity).
- **FR-011**: All new strings exist in `en` and `ar`; new env vars are documented in `.env.example`.

### Key Entities

- Redis keys: `refresh:<token>` → `{ user_id, organization_id, branch_id, user_agent, created_at }`; `refresh:user:<user_id>` (set of tokens); `login:fail:<user_id>` (counter); `login:lock:<user_id>`; `reset:<token>` → `user_id`. No new database tables.

## Success Criteria *(mandatory)*

- **SC-001**: Automated tests cover rotation, reuse rejection, logout (single/all), inactive-user refresh, lockout after 5 failures with 423 and reset on success, forgot/reset happy path + single use + revocation + weak password.
- **SC-002**: The client interceptor test proves: one refresh for concurrent 401s, retried requests carry the new token, refresh failure clears the session.
- **SC-003**: `POST /auth/refresh` p95 < 20 ms locally (Redis round-trips only).
- **SC-004**: Forgot/reset pages render in both languages and submit the expected payloads (client tests).

## Assumptions

- Access tokens stay stateless JWTs (no denylist); revocation acts on refresh tokens, which caps exposure at `JWT_EXPIRES_IN`.
- One refresh token per device/login; a user may hold many.
- The reset link targets the SPA (`CLIENT_URL`, default `http://localhost:5173`).
- Rate limiting of public endpoints beyond the lockout is part of Phase 6 hardening.
