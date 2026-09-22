# Tasks: Complete Authentication Flow

**Input**: `/specs/005-auth-refresh-tokens/` (plan, research R1–R7, data-model incl. contracts, quickstart)

**Tests**: included (constitution IX).

## Phase 1: Setup

- [X] T001 `npm i nodemailer` + `npm i -D @types/nodemailer` in `server/`; add `JWT_REFRESH_EXPIRES_IN`, `LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`, `PASSWORD_RESET_TTL_MINUTES`, `CLIENT_URL`, `SMTP_*`, `EMAIL_FROM` to `src/config/env.ts` and `.env.example`
- [X] T002 [P] Server locale keys (data-model) in `src/config/locales/{en,ar}/translation.json`
- [X] T003 [P] Client locale keys (data-model) in `client/public/locales/{en,ar}/translation.json`
- [X] T004 Create `server/src/shared/mailer.ts` (smtp | log | memory outbox) with `sendMail`, `outbox`, `resetOutbox`

## Phase 2: Foundational

- [X] T005 Extend `server/src/modules/auth/auth.repository.ts` with the Redis store: `saveRefreshToken`, `consumeRefreshToken`, `revokeRefreshToken`, `revokeAllRefreshTokens`, `recordLoginFailure`, `isLocked`, `clearLoginFailures`, `saveResetToken`, `consumeResetToken`, `findUserById`, `updatePasswordById`
- [X] T006 Create `auth.constants.ts` (durations parsing, key prefixes) and rewrite `auth.service.ts`: `loginUser` (lockout + pair), `refreshSession`, `logout`, `forgotPassword`, `resetPassword`
- [X] T007 Update `auth.validator.ts` (`validateRefresh`, `validateLogout`, `validateForgotPassword`, `validateResetPassword`), `auth.controller.ts`, `auth.routes.ts`

## Phase 3: US1 — Sessions (P1)

- [X] T008 [US1] Tests `server/tests/auth/refresh.test.ts` — pair on login, rotation, reuse → 401, logout single/all, inactive user refresh → 401, validation; update `tests/modules/auth.test.ts` expectations (logout message) and `tests/setup/db.ts` to `quit()` the Redis client
- [X] T009 [US1] Client `api/auth.ts` (`refresh`, `logout(refreshToken, all)`, `forgotPassword`, `resetPassword`, `LoginResult.refresh_token`), `api/client.ts` single-flight refresh interceptor + `auth:session-expired` event, `context/AuthContext.tsx` (refresh token in session, API logout, event listener), `Login.tsx` stores the pair
- [X] T010 [US1] Client tests `test/api/client.test.ts` (refresh once for concurrent 401s, retry with new token, failure clears session), update `test/pages/Login.test.tsx` and `test/render.tsx`/mocks if needed

## Phase 4: US2 — Lockout (P1)

- [X] T011 [US2] Tests `server/tests/auth/lockout.test.ts` — 5 failures → 423 even with correct password, message includes minutes, unknown email stays 401, success resets counter, unlock after key removal

## Phase 5: US3 — Forgot / reset (P2)

- [X] T012 [US3] Tests `server/tests/auth/reset.test.ts` — always 200, mail in outbox with link+token, reset works, token single-use, refresh tokens revoked, weak password 400, inactive account sends nothing
- [X] T013 [US3] Client pages `pages/ForgotPassword.tsx`, `pages/ResetPassword.tsx`; routes; *Forgot password?* link in `Login.tsx`
- [X] T014 [US3] Client tests `test/pages/ForgotPassword.test.tsx`, `test/pages/ResetPassword.test.tsx` (payloads, mismatch, success banner, Arabic)

## Phase 6: Polish

- [X] T015 Extend `tests/architecture/auth-matrix.test.ts` PUBLIC list unchanged (verify) and `tests/rbac/matrix.test.ts` untouched; run server + client suites, lint, builds
- [X] T016 Update `CLAUDE.md`, `phases.md`, `specs/README.md` (005 ✅), constitution drift (remove auth stub; v1.0.4), `docs/status-report.md`

## Dependencies

Setup → Foundational → US1 → US2 → US3 → Polish. T002/T003 parallel; T009 after T007.
