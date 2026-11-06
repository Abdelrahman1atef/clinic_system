# Research — 005 auth-refresh-tokens

## R1 — Refresh token format and storage
**Decision**: opaque 48-byte random token (base64url) — never a JWT — stored as `refresh:<token>` in Redis with the 7-day TTL and the session context (user, org, branch, user agent, issued at); `refresh:user:<id>` is a Redis set of the user's tokens (TTL renewed on each add) for "logout everywhere" and password-reset revocation.
**Rationale**: opaque tokens are revocable by deletion and carry no claims to leak; Redis TTL enforces expiry with no cron.
**Alternatives**: JWT refresh tokens (revocation needs a denylist anyway), a DB table (spec §6 says Redis).

## R2 — Rotation and reuse
**Decision**: every refresh deletes the presented token and issues a new pair (rotation). A presented token that does not exist → 401. No reuse-family tracking in MVP (documented; Phase 6 may add).
> **Amended 2026-11-06 (DOC-02):** Superseded by 026 R3: rotation keeps a 20 s grace window and reuse detection (a spent token presented after it revokes every session of the user) - `server/src/modules/auth/auth.constants.ts:12-16`. Rate limiting also exists (`auth.routes.ts:29`).

## R3 — Lockout counters
**Decision**: per-user keys `login:fail:<user_id>` (INCR, TTL = lock window) and `login:lock:<user_id>` (TTL = LOGIN_LOCK_MINUTES); the lock is checked before the password comparison; success deletes both. Unknown emails skip counters entirely (no enumeration). 423 Locked with the remaining minutes interpolated into the message.
> **Amended 2026-11-06 (DOC-02):** Since 035 the counters are keyed by the identity id (`login:fail:<identity_id>`, `login:lock:<identity_id>`; `auth.service.ts:282-294`), and since D13 an unknown e-mail is counted under a hash of the address so it locks exactly like a known one (`auth.service.ts:262-275`).

## R4 — Mail transport
**Decision**: `nodemailer` behind `shared/mailer.ts` — `smtp` when `SMTP_HOST` is set, otherwise `log` (winston warn with the link) (amended 2026-11-06, DOC-02: the link is no longer logged, only `mail.not_configured` with the kind and text length - `server/src/shared/mailer.ts:96`, 029 FR-015) — and `memory` under test exposing `outbox` for assertions. Spec App. B already lists the SMTP variables; Module 9 (014) reuses this mailer for the email channel.

## R5 — Client refresh
**Decision**: response interceptor: on 401 for a request not under `/auth/` and not already retried, await a shared in-flight refresh promise (single-flight), store the new pair (`localStorage` token/refresh_token) (amended 2026-11-06, DOC-02: superseded by 026 - access token in memory only, refresh via the HttpOnly cookie; `client/src/api/client.ts`), set the header and retry once. On refresh failure: clear session storage and dispatch the `window` event `auth:session-expired`; `AuthProvider` listens and drops the user so `ProtectedRoute` redirects to `/login`.

## R6 — Sign-out
**Decision**: `AuthContext.logout()` calls `POST /auth/logout { refresh_token }` best-effort (errors ignored) then clears the session. `all: true` is used server-side by password reset; a UI control for "sign out everywhere" can reuse it later.

## R7 — Reset link
**Decision**: `CLIENT_URL/reset-password?token=<token>`; `ResetPassword` reads `token` from the query string, shows new password + confirmation, and on success routes to `/login` with a success banner.
