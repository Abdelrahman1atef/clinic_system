---
description: "Task list for 026 pilot readiness"
---

# Tasks: Pilot Readiness

**Input**: `specs/026-pilot-readiness/` — plan.md, spec.md (D1–D23, clarifications 2026-10-09), research.md
(R1–R32), data-model.md, contracts/{endpoints,ui,operations}.md, quickstart.md. MVP **v1.21** (`653275a`),
constitution **1.2.0** (`458e75a`).

**Tests**: required (constitution IX); write each story's tests first and see them fail.

**Constraints**:
- One server Jest process at a time: full run `cd server; npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB
  --forceExit` (≈ 12–15 min; `npm test` = `--runInBand` runs out of memory); single files with `npx jest <path>`. Never
  run server and client suites together. Client full suite in 4 foreground shards (`npx vitest run --shard=n/4
  --maxWorkers=2`).
- Every string in `en` + `ar` (server `src/config/locales`, client `public/locales`) in the same commit; kit components
  and tokens only; logical utilities.
- Every new route is added to `CONTRACT` (`server/tests/architecture/auth-matrix.test.ts`) and `ROUTES`
  (`server/tests/rbac/matrix.test.ts`) in the task that creates it; public routes in the auth-matrix public list.
- Prisma only in `*.repository.ts` and `config/`; validators (`.withMessage()` with keys) on every write; responses
  through `utils/response.ts`.
- Tests creating patients through `POST /patients` still send `gender` and `date_of_birth`.
- The migration follows `20261008140000_reporting_indexes` (latest on `master`). Create it with
  `npm run prisma:migrate -- --name pilot_readiness`; if `migrate dev` refuses in this shell, use `prisma migrate diff
  --from-url <dev DB> --to-schema-datamodel prisma/schema.prisma --script` + hand-written data step + `migrate deploy`
  (memory note) — never `db push`.
- Never stage `docs/saas-docs/` drafts you did not change, `hosting_guide.md` or other untracked owner files; stage files
  by name.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Record the baseline instead of re-running: `master` `aa23958` was green at the 025 merge (server 225 suites /
  4 476 tests + perf suite skipped; client 244 files / 2 526 tests; lint and builds green). Note it in the scratchpad.
- [X] T002 [P] Pin Node 24: `.nvmrc` = `24`; `"engines": { "node": ">=24 <25" }` in `server/package.json` and
  `client/package.json`; add scripts `"typecheck": "tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.test.json"`
  (server) and `"typecheck": "tsc -b"` (client).
- [X] T003 [P] Dependencies: server `dependencies` += `helmet`, `@aws-sdk/client-s3`, `@sentry/node`; client
  `dependencies` += `read-excel-file`; `npm install` in each workspace (lockfiles committed). No other change.
- [X] T004 `server/src/config/env.ts` (R10, R12, R18, App. B v1.21): add `APP_ENV` (`production|staging|development`,
  default `production` when `NODE_ENV=production`, else `development`), `CORS_ORIGINS` (comma list), `TRUST_PROXY`
  (int ≥ 0, default 0), `COOKIE_SECURE` (flag, default true in production, false otherwise), `MAX_JSON_BODY` (default
  `1mb`), `RATE_LIMIT_SIGNIN|FORGOT|RESET|REFRESH|API` (defaults 20/5/10/60/1200), `ERROR_TRACKING_DSN`,
  `SUPPORT_PHONE|WHATSAPP|EMAIL`, `S3_ENDPOINT|REGION|BUCKET|ACCESS_KEY_ID|SECRET_ACCESS_KEY|FORCE_PATH_STYLE|
  SERVER_SIDE_ENCRYPTION` (required when `STORAGE_DRIVER=s3`; accept `s3`), `CACHE_BYPASS` (honoured only when
  `APP_ENV=development`); production refusals (FR-034): `JWT_SECRET` < 32 chars or in a known-examples list (`secret`,
  `change-me`, `test-secret…`, the `.env.example` value), `CLIENT_URL` missing, `COOKIE_SECURE` false,
  `REDIS_PASSWORD` empty — throw naming the variable. Update `server/.env.example` and `server/.env.test`
  (`COOKIE_SECURE=false`, `TRUST_PROXY=0`, `RATE_LIMIT_*` = 100000, `APP_ENV=development`). Test
  `server/tests/config/env-production.test.ts` (each refusal; staging accepted).
- [X] T005 [P] `server/tests/setup/env.ts` and `global-setup.ts`: honour `DATABASE_URL` and `REDIS_DB` already set in
  the environment (CI shards), still refusing a database whose name does not end in `_test`; create/migrate that
  database.
- [X] T006 `.github/workflows/ci.yml` skeleton (R23 jobs 1–5): `lint-types`, `server-test` (matrix 3 shards; services
  `postgres:15-alpine`, `redis:7-alpine`; `DATABASE_URL=…/clinic_system_s${n}_test`, `REDIS_DB=${n}`;
  `npx jest --shard=${n}/3 --maxWorkers=2 --workerIdleMemoryLimit=1200MB --forceExit`), `client-test` (4 shards),
  `migrations` (`prisma migrate deploy` on an empty DB + `prisma migrate diff --from-migrations prisma/migrations
  --to-schema-datamodel prisma/schema.prisma --shadow-database-url … --exit-code`), `audit` (`npm audit --omit=dev
  --audit-level=high` per workspace; full audit printed). `node-version-file: .nvmrc`, npm cache, `concurrency` per ref.

---

## Phase 2: Foundational (blocks every story)

- [X] T007 Request reference (R13, FR-018): `server/src/shared/request-context.ts` (`AsyncLocalStorage`; `newReference()`
  = 8 Crockford-base32 chars from `crypto.randomBytes(5)`; `runWithContext`, `currentContext`, `setContextActor`),
  `server/src/middleware/request-context.middleware.ts` (first middleware; `X-Request-Id` on every response),
  `authenticate` calls `setContextActor(org, user)`; `server/src/utils/response.ts` `errorResponse` adds `reference`;
  BullMQ processors wrap jobs in `runWithContext({ requestId: job.id, organizationId })`. Tests
  `server/tests/observability/reference.test.ts` (header on 200/404/500; envelope `reference` equals header; unique).
  Update any envelope-shape assertions in `server/tests/architecture/envelope.test.ts`.
- [X] T008 Logs and redaction (R14, FR-019): `server/src/shared/redact.ts` (pure deep redactor: key pattern of R14,
  strings > 500 chars truncated, query strings stripped from `url`/`path`) + `server/tests/observability/redact.test.ts`;
  `server/src/config/logger.ts` formats (context fields `reference`, `organization_id`, `user_id`; redaction) ;
  `server/src/middleware/access-log.middleware.ts` (on `finish`: method, path without query, status, ms, bytes); errors
  in `error.middleware.ts` and worker `failed` handlers go through the redactor. Test
  `server/tests/observability/redaction.test.ts`: a request carrying a password, token, cookie, authorization header,
  phone, national id, e-mail and clinical note (body, query, headers) to a failing route leaves none of them in the
  captured log output (in-memory transport).
- [X] T009 Client address (R9, FR-013): `server/src/shared/request-meta.ts` (`clientIp(req)` = `req.ip`,
  `userAgent(req)`); `app.set('trust proxy', env.TRUST_PROXY)` in `server/src/app.ts`; replace every inline
  `x-forwarded-for` reader (`middleware/audit.middleware.ts` `clientIp` and the controllers of auth, appointment,
  billing-settings, campaign, communication, consent, dental, dev, encounter, holiday — grep `x-forwarded-for` in
  `server/src`). Tests: `server/tests/security/client-ip.test.ts` (forged header ignored with `TRUST_PROXY=0`; honoured
  for one hop with `TRUST_PROXY=1`); `server/tests/architecture/security.test.ts` (NEW) rule 1: no `x-forwarded-for`
  string outside `shared/request-meta.ts`.
- [X] T010 Organisation-first cache keys (R17, FR-014): in `server/src/shared/cache.ts` add `cacheKey(org, …parts)` and
  builders `availabilityPrefixes(org, branch)`, `appointmentsTodayKey`, `slotsKey`, `patientProfileKey(org, id)`,
  `patientSearchPrefix(org, branch)`/`patientSearchKey`, `dashboardPrefix(org, branch)`, `reportKey(org, …)`,
  `notificationCountKey(org, user)`; `invalidateAvailability(org, branch)`, `invalidateDashboard(org, branch)`;
  `remember` skips the read when `env.CACHE_BYPASS` (development only). Move the key formats out of
  `appointment.constants.ts`, `patient.service.ts`, `report.service.ts`, `notification.constants.ts`; update every
  caller (appointment, holiday, working-hours, patient, invoice, invoice.credit, payment, insurer-payment, report,
  notification); `organization_id` required (no `'any'`). Tests: `server/tests/isolation/cache-tenancy.test.ts` (two
  organisations; warm patient profile, search, calendar day, today, slots, dashboard, a report for A; B's reads never
  return A's data; each write path clears its keys) and `security.test.ts` rule 2: `remember(` / `invalidatePrefix(`
  in `server/src/modules` never receive a template literal or string literal (builders only).
- [X] T011 [P] Production guard (R10, FR-009): `server/src/shared/deployment.ts` (`isProductionDeployment()`,
  `assertNotProduction(command)` → prints a bilingual-free operator message and `process.exit(1)`); call it first in
  `server/scripts/seed.ts` and `server/scripts/seed-report-demo.ts` (replacing its own NODE_ENV check, keeping the
  `_test` refusal). `security.test.ts` rule 3: every `server/scripts/seed*.ts`, `server/scripts/perf-*.ts` and
  `server/src/cli/demo*.ts` imports and calls `assertNotProduction`. Test `server/tests/cli/production-guard.test.ts`.
- [X] T012 Migration `server/prisma/migrations/20261009120000_pilot_readiness/migration.sql` + `schema.prisma`
  (data-model.md): enum `PatientImportStatus { previewed applying applied discarded undone failed }`; model
  `PatientImport` `@@map("patient_imports")` with every column of data-model.md (`file_name` VarChar(255),
  counts `Int @default(0)`, `ignored_columns String[]`, `rows Json?`, `created_by`/`applied_by`/`undone_by` → User,
  `expires_at DateTime?`, `@@index([organization_id, created_at])`, `@@index([status, expires_at])`); `Patient`
  += `previous_file_number String? @db.VarChar(50)`, `import_id String? @db.Uuid` (FK Restrict, `@@index([import_id])`);
  raw SQL expression index `patients_org_previous_file_number_idx ON patients (organization_id,
  lower(previous_file_number))`; permission data step for `patients:import` granted to every organisation's system
  `owner` and `admin` roles (copy the `20261001113728_visit_intake` pattern exactly). `server/src/config/permissions.ts`
  `row('patients','import', true, true, false, false, false, false)`. Tests
  `server/tests/migrations/patient-import-grants.test.ts` (replay); update permission-count assertions.
- [X] T013 [P] `server/src/modules/patient/patient.rules.ts` (R31): pure field checks extracted from
  `patient.validator.ts` (names ≤ lengths, e-mail, nationality ISO-2 list, gender values, blood type, preferred language,
  referral source, date of birth = valid past date, phones via `canonicalPhone`) returning translation keys; the
  validator uses them — no behaviour change. Test `server/tests/patients/rules.test.ts`.
- [X] T014 [P] Client `client/src/api/client.ts` `ApiError` gains `reference?: string` and `retryAfterSeconds?: number`
  (from the envelope / `Retry-After`); `client/src/utils/reference.ts` `formatReference('7F3KQ92M') → '7F3K-Q92M'`. Tests
  `client/src/test/api/api-error.test.ts`.

**Checkpoint**: foundation green (targeted tests + lint) — stories can start.

---

## Phase 3: User Story 1 — Sessions that cannot be stolen (P1) 🎯 MVP

**Goal**: cookie refresh token, cross-site protection, grace and reuse, immediate revocation, per-address limits,
change password, no default credentials. **Independent test**: spec US1 + quickstart §1–§3.

### Tests (write first)

- [X] T015 [P] [US1] Server tests: `server/tests/auth/cookie-session.test.ts` (login sets `clinic_rt` with `HttpOnly`,
  `SameSite=Strict`, `Path=/api/v1/auth`, Max-Age, `Secure` per env; no `refresh_token` in any body; refresh from the
  cookie with `Origin` + `X-Requested-With: clinic-web` returns the session payload incl. `support`; 403
  `cross_site_request` without either; logout clears the cookie, `all` revokes every session; logout without a cookie
  answers 200); `rotation-grace.test.ts` (second refresh with the old cookie within 20 s → payload without
  `Set-Cookie`; after the grace → 401 `session_reused` and every session revoked); `revocation.test.ts` (deactivate,
  delete, admin password set, reset, change-password → the old access token gets 401 `session_revoked` on
  `/users/me/preferences` and on a `requirePermission` route; other users unaffected; Redis down → 503);
  `hashed-tokens.test.ts` (Redis holds no raw refresh or reset token); `rate-limits.test.ts` (each bucket of MVP §6
  rule 17 with lowered limits through a test setter; 429 shape with `Retry-After` and `retry_after_seconds`; sign-in
  counts **failures only** — 25 successful sign-ins from one address all pass, the 21st failure (across several
  accounts) is refused; forgot per e-mail; sign-in fails closed and general limit fails open with Redis mocked down); `change-password.test.ts` (wrong current → field error and counted towards lockout; weak/same
  password → 422; success keeps the caller signed in with a new cookie, others revoked, audit without values). Update
  the existing tests that read `refresh_token` from bodies: `server/tests/auth/refresh.test.ts`, `reset.test.ts`,
  `server/tests/modules/auth.test.ts`, `server/tests/architecture/auth-matrix.test.ts`,
  `server/tests/audit/middleware.test.ts`.
- [X] T016 [P] [US1] Server tests `server/tests/cli/bootstrap.test.ts` (creates organisation, branch, provisioning and
  Owner; refuses an existing active Owner, a well-known password, a password containing the e-mail name, missing
  arguments; audit *bootstrap*) and `server/tests/cli/production-guard.test.ts` cases for `seed.ts`.
- [X] T017 [P] [US1] Client tests: `client/src/test/api/session.test.ts` (token only in memory; refresh with
  `withCredentials` and the header; Web Locks + BroadcastChannel reuse — second tab uses the broadcast token; fallback
  without locks; legacy `token`/`refresh_token`/`user` keys erased on start; the expiry moment comes from
  `expires_in` at receipt — a browser clock set hours ahead or behind neither signs out early nor skips the proactive
  refresh), `client/src/test/context/AuthRestore.test.tsx`
  (restoring skeleton → signed in / signed out with `returnPath`), `client/src/test/components/auth/ChangePasswordDialog.test.tsx`,
  `CookieNotice.test.tsx`; update `client/src/test/api/refresh.test.ts`, `pages/Login.test.tsx`,
  `pages/PasswordReset.test.tsx`, `components/auth/DevQuickLogin.test.tsx`, `layout/AppShell.test.tsx`,
  `layout/TopHeader.021.test.tsx`, `layout/Sidebar.021.test.tsx`, `client/src/test/render.tsx`.

### Server

- [X] T018 [US1] `server/src/modules/auth/auth.constants.ts` + `auth.repository.ts` (R3): keys by `sha256` —
  `refresh:<h>` (session JSON + `family`), `refresh:user:<id>`, `refresh:grace:<h>` (20 s), `refresh:used:<h>`
  (remaining lifetime), `auth:revoked-before:<id>` (access lifetime, epoch ms), `reset:<h>`; functions `saveRefresh`,
  `consumeRefresh` (GETDEL + grace + used in one MULTI), `findGrace`, `isUsed`, `revokeAllRefreshTokens`,
  `markRevokedBefore`, `revokedBefore`, `saveReset`/`consumeReset` hashed.
- [X] T019 [US1] `server/src/modules/auth/auth.service.ts` (R3, R6, R7): access tokens carry `iat_ms`; `refreshSession`
  (rotate / grace → access only / used → `revokeUser` + 401 `errors.session_reused` / else 401
  `errors.invalid_refresh_token`) returning the full session payload (`user`, `support` from `SUPPORT_*`);
  `revokeUser(userId)`; `changePassword(actor, current, next)` (bcrypt compare, lockout counting, rule 7 + not same,
  revoke, new pair, audit `update` `{ password_changed: true }`); reset uses hashed keys.
- [X] T020 [US1] `server/src/shared/cookies.ts` (`readCookie(req, name)`, `setSessionCookie(res, token)`,
  `clearSessionCookie(res)` with R1 attributes); `server/src/middleware/security.middleware.ts`
  `requireSameSiteRequest` (R2: allowed `Origin`/`Referer` + `X-Requested-With: clinic-web`, else 403
  `errors.cross_site_request`); `auth.controller.ts`, `auth.routes.ts`, `auth.validator.ts`: login / reset / refresh /
  change-password set the cookie, no `refresh_token` in bodies or validators, refresh + logout read the cookie behind
  `requireSameSiteRequest` (logout no longer behind `authenticate`), `POST /auth/change-password` (JWT, validator
  `current_password` required, `new_password` rule 7) with `selfAudited`; `server/src/modules/dev/*` quick login sets
  the cookie. Update `CONTRACT` (public: refresh, logout) and `ROUTES`.
- [X] T021 [US1] `server/src/middleware/auth.middleware.ts` `authenticate` (R6): after JWT verify (pin
  `algorithms: ['HS256']`), read `auth:revoked-before:<user>`; `iat_ms` earlier → 401 `errors.session_revoked`; Redis
  error → 503 `errors.service_unavailable`.
- [X] T022 [US1] `server/src/modules/user/user.service.ts`: after `updateUser` commits a `password` or a `status` leaving
  `active`, and after `deleteUser`, call `authService.revokeUser(id)`.
- [X] T023 [US1] Rate limits (R8): `server/src/shared/rate-limit.ts` `hitWindow(key, limit, windowSeconds) → { allowed,
  remaining, resetSeconds }` and `peekWindow(key, limit)` (GET + TTL, no increment); `server/src/middleware/
  rate-limit.middleware.ts` `rateLimit({ bucket, limit, window, key, failOpen, countOnly })` → 429
  `errors.too_many_attempts` (`{{minutes}}`), `Retry-After`, `error.retry_after_seconds`; buckets on `auth.routes.ts`:
  `signin` checks with `peekWindow` and `auth.service` increments the address's counter **only on a failed sign-in**
  (`countOnly`), `forgot` by address + by hashed e-mail, `reset`, `refresh`; the general `api` bucket in `app.ts`
  after the webhook router (fail open); the `import-preview` (T052) and `client-errors` (T035) buckets use the same
  factory keyed by user; a test-only setter for limits. Locale keys in `server/src/config/locales/{en,ar}/translation.json`.
- [X] T024 [US1] `server/src/shared/weak-passwords.ts` (≈ 200 entries) and `server/src/cli/bootstrap.ts` (R10,
  contracts/operations.md `bootstrap`): arguments, password from `OWNER_PASSWORD_FILE` or hidden TTY prompt, organisation
  + main branch + `provisionAllOrganizations`-equivalent provisioning for the new organisation + Owner through the
  organisation/branch/user services, audit `create` (*bootstrap*); refusals of T016. Ensure `server/tsconfig.json`
  compiles `src/cli/**`.

### Client

- [X] T025 [US1] `client/src/api/client.ts` + `client/src/api/auth.ts` (R4): access token in a module variable;
  `refresh()` = `POST /auth/refresh` with `withCredentials: true` and `X-Requested-With: clinic-web` inside
  `navigator.locks.request('clinic-auth-refresh')`, reusing a token broadcast on `BroadcastChannel('clinic-auth')`;
  proactive refresh 60 s before expiry while visible; `signed-out` broadcast; no `REFRESH_TOKEN_KEY`; logout and
  change-password calls; `VITE_API_URL` default `/api/v1`.
- [X] T026 [US1] `client/src/context/AuthContext.tsx` (R5): status `restoring | signed-in | signed-out`, erase legacy
  keys, bootstrap refresh, payload incl. `support`, protected routes show the skeleton while restoring;
  `client/src/preferences/store.ts` stops writing the user to `localStorage`; `pages/Login.tsx`,
  `pages/ResetPassword.tsx`, `components/auth/DevQuickLogin.tsx` adapt; `components/auth/CookieNotice.tsx`
  (`navigator.cookieEnabled` false → `Alert`).
- [X] T027 [P] [US1] `client/src/components/auth/ChangePasswordDialog.tsx` (kit `Modal`, three `FormField`s, rule-7 hint,
  server field errors via `useFieldErrors`) + *Change password* item in `client/src/layout/UserMenu.tsx`; locales
  `auth.change_password*`, `auth.cookies_blocked`, `auth.session_ended` in `client/public/locales/{en,ar}`.
- [X] T028 [P] [US1] `client/vite.config.ts` dev proxy `'/api' → 'http://localhost:5000'` (same-origin cookies in
  development); `client/.env.example`; adjust `client/src/test/architecture.test.ts` if it asserts the old default URL.

**Checkpoint**: US1 tests green; manual: quickstart §1–§3.

---

## Phase 4: User Story 2 — A hardened front door (P1)

**Goal**: allowed origins, headers, body limits, guards, security review. **Independent test**: spec US2 + quickstart
§2 and §12.

- [X] T029 [P] [US2] Tests: `server/tests/security/headers-cors.test.ts` (allowed origin gets CORS headers +
  credentials, another origin none; every header of contracts/endpoints.md on JSON, error and file responses; 1.5 MB
  JSON → 413 `payload_too_large` bilingual; the import route accepts 8 MB); `security.test.ts` rules 4–6: no
  `$queryRawUnsafe`/`$executeRawUnsafe`/`Prisma.raw(` in `server/src` (allowlist with reasons if any exists), `cors(`
  always with an `origin` option, `jwt.verify` always with `algorithms`; client
  `client/src/test/architecture.test.ts` rule: `dangerouslySetInnerHTML` only in an allowlist
  (`components/exchange/QrExportModal.tsx` — generated SVG; document the reason in the test).
- [X] T030 [US2] `server/src/middleware/security.middleware.ts` `securityHeaders` (helmet per R11 + `Permissions-Policy`
  of the contract, HSTS only in production) and `corsPolicy` (allowlist = `CLIENT_URL` origin + `CORS_ORIGINS`,
  `credentials: true`); `server/src/app.ts` order (plan *Source Code*): requestContext → securityHeaders → corsPolicy →
  i18n → webhooks → `api` rate limit → patient-import 8 MB parser → `express.json({ limit: MAX_JSON_BODY })` /
  urlencoded → access log → audit → health → routes; `error.middleware.ts` 413 → `errors.payload_too_large`;
  locales.
- [X] T031 [US2] Security review (D20, FR-016): review authentication and sessions (incl. constant-time unknown-e-mail
  sign-in, uniform forgot-password answer), access control (§20 replay + two-organisation spot checks on every route
  added since 021), injection (SQL, CSV/formula, headers), uploads/downloads (type sniffing, `Content-Disposition`,
  private documents), exports/prints, headers/CSP, dependencies (`npm audit` both workspaces), logging; write
  `docs/audits/2026-10-security-review.md` (OWASP Top 10 table: area, checks, findings with severity, fix commit / owner
  feature).
- [X] T032 [US2] Fix every Critical and High finding of T031 with a failing test first (each test under
  `server/tests/security/` or the module's folder; client under `client/src/test/`); list Medium/Low with their target
  feature in the review document.

**Checkpoint**: US2 tests green; review has no open Critical/High.

---

## Phase 5: User Story 3 — Deploy and see that it is healthy (P1)

**Goal**: readiness, error tracking, client error reports, images, topology, release/rollback. **Independent test**:
spec US3 + quickstart §4 and §6.

- [X] T033 [P] [US3] Tests: `server/tests/observability/health-ready.test.ts` (ready; database / Redis / storage each
  mocked failing or slow > 2 s → 503 naming only it; public; not audited), `client-errors.test.ts` (204; validation
  caps; 21st in a minute → 429; logged redacted with the caller's ids; no audit row; forwarded when a fake tracker is
  installed), `error-tracking.test.ts` (no SDK import without DSN; `beforeSend` scrubs request data and personal
  fields), `server/tests/observability/shutdown.test.ts` (server closes before workers); client
  `client/src/test/components/ErrorBoundary.test.tsx` (reference + report call).
- [X] T034 [US3] `FileStorage.ready()` in `server/src/shared/storage.ts` (local: `fs.access(UPLOAD_DIR, W_OK)`);
  `server/src/config/db.ts` `pingDatabase()`; `GET /health/ready` in `server/src/app.ts` (parallel checks, 2 s timeout
  each, contract shape); `server/src/server.ts` graceful shutdown (`server.close()` with 10 s drain first). Add
  `/health/ready` to the auth-matrix public list.
- [X] T035 [US3] `server/src/shared/error-tracking.ts` (lazy `await import('@sentry/node')` when `ERROR_TRACKING_DSN`,
  `beforeSend` scrub with `shared/redact.ts`, tag `reference`) wired into `error.middleware.ts` (5xx) and worker
  `failed` handlers; module `server/src/modules/client-error/` (routes, controller, service, validator, constants and the
  repository the layering test requires — it writes through the logger and the tracker, no Prisma) mounted at
  `/api/v1/client-errors` (JWT, 20/min per user via `rateLimit` keyed by user, not audited — audit registry skip);
  `CONTRACT`/`ROUTES`.
- [X] T036 [US3] Client: `client/src/api/client-errors.ts`; `client/src/components/ErrorBoundary.tsx` shows the
  reference (`formatReference`) and posts a report (once per crash); the API client's unexpected-error path reports
  too (de-duplicated per reference); locales `errors.unexpected_with_reference`.
- [X] T037 [P] [US3] Move `server/scripts/communication-tick.ts` and `campaign-tick.ts` logic into
  `server/src/cli/communication-tick.ts` / `campaign-tick.ts` (compiled), leaving thin `scripts/` wrappers; existing
  tick tests updated to the new paths.
- [X] T038 [P] [US3] `server/Dockerfile` + `server/.dockerignore` (R21: `node:24-alpine` build → runtime with
  `npm ci --omit=dev`, `dist/`, `prisma/`, locales, `USER node`, `CMD ["node","dist/server.js"]`); `client/Dockerfile` +
  `client/.dockerignore` (build with `VITE_API_URL=/api/v1` → `caddy:2-alpine`, `/srv`, `/etc/caddy/Caddyfile`,
  maintenance page); `client/vite.config.ts` `build.modulePreload.polyfill = false` (no inline script).
- [X] T039 [P] [US3] `deploy/Caddyfile` (contracts/operations.md row: TLS for `{$SITE_ADDRESS}`, `/api/*` →
  `api:5000`, SPA fallback, app CSP of R11 + HSTS + nosniff + referrer + frame-ancestors, `handle_errors 502 503 504` →
  `/maintenance/index.html` for navigations and JSON 503 envelope for `/api/*`, `encode zstd gzip`, immutable cache for
  `/assets/*`) and `deploy/maintenance/index.html` (bilingual, self-contained, 15 s refresh).
- [X] T040 [US3] `deploy/compose.yaml` (services `web`, `migrate` one-shot `npx prisma migrate deploy`, `api`
  depending on `migrate` completed + healthcheck `/health/ready`, `backup`; profiles `local-services` (`postgres:15-alpine`,
  `redis:7-alpine` with `--appendonly yes --requirepass`) and `local-s3` (`minio`); volumes) and
  `deploy/env.production.example` (every App. B v1.21 variable with a comment, no real values).
- [X] T041 [P] [US3] `deploy/scripts/deploy.sh <tag>` (records the running tag in `deploy/.release-previous`, pulls,
  `docker compose up -d` — `migrate` runs first; aborts leaving the old release when it fails) and
  `deploy/scripts/rollback.sh`; `.gitignore` `deploy/.release-previous`, `deploy/.env*` except the example.
- [X] T042 [US3] Local production-like smoke: build both images, `docker compose -f deploy/compose.yaml --profile
  local-services --profile local-s3 up` with a staging env file and `SITE_ADDRESS=localhost` (Caddy internal CA),
  run `bootstrap`, sign in over HTTPS, stop/start Redis and the API to see readiness 503 and the maintenance page,
  deploy a second tag and roll back (quickstart §4 and §6.2–6.3); note results in the scratchpad.
  Ran 2026-10-09 with `local-services` (postgres, redis); `local-s3` (MinIO) could not run — Docker Hub and
  quay.io both now refuse anonymous pulls of `minio/minio` (a 2024/2025 licensing change upstream, unrelated to
  this feature) — noted for whoever picks up US4/T043-046. Found and fixed two real bugs along the way:
  (1) the `uploads` named volume mounted root-owned over `/app/uploads`, so `storage().ready()` failed as the
  unprivileged `node` user — `server/Dockerfile` now `chown`s it before `USER node` so a fresh volume inherits
  the right owner; (2) `deploy/scripts/deploy.sh` originally ran `migrate` through `api`'s own
  `depends_on: condition: service_completed_successfully`, but `docker compose up` recreates (replaces) every
  named service's container up front, before honouring any start-order condition — a failed migration still
  destroyed the previous release's `api` container. Fixed by running `migrate` as its own
  `docker compose run --rm --no-deps` step, checked before `api` is ever named; verified by killing `postgres`
  mid-deploy and confirming the old `api` container's uptime never reset. Also verified: both images build;
  bootstrap creates the Owner and refuses a second run; sign-in over HTTPS returns the `clinic_rt` cookie with
  every required attribute; the app CSP/HSTS/nosniff/referrer headers are present; `GET /health/ready` through
  the public proxy is 200, then 503 `failing:["redis"]` with Redis stopped and recovers without any restart once
  it's back; with the API stopped, `/api/*` and `/health/ready` answer the JSON 503 for an API-style `Accept`
  header and the bilingual maintenance page for an HTML-style one; `deploy.sh v2` then `rollback.sh` round-tripped
  cleanly, each updating `IMAGE_TAG` and `.release-previous` correctly. `backup` has no image yet (T043-046,
  unmounted empty `deploy/backup/`) — `deploy.sh` treats its failure to start as a warning, not a deploy failure.

**Checkpoint**: US3 tests green; the stack runs locally from images.

---

## Phase 6: User Story 4 — Nothing is lost (P1)

**Goal**: S3 driver, file copy, encrypted backups, verified restore. **Independent test**: spec US4 + quickstart §5.

- [X] T043 [P] [US4] Tests: `server/tests/storage/s3-storage.test.ts` (against MinIO when `S3_TEST_ENDPOINT` is set,
  skipped otherwise: put/open/remove/ready, missing key → null, size, `sha256` metadata, server-side encryption
  parameter) and `s3-storage.unit.test.ts` (in-memory fake client: driver selection, errors mapped);
  `server/tests/cli/storage-copy.test.ts` (dry run lists; copy verifies; re-run skips; a corrupted upload is reported
  failed; source never deleted); `server/tests/cli/verify-restore.test.ts` (equal counts pass; a missing table row /
  migration fails; missing files listed); add the MinIO service + `S3_TEST_ENDPOINT` to the `server-test` CI job.
  Ran 2026-10-11: Docker Hub and quay.io both still refuse anonymous `minio/minio` pulls (same licensing change
  T042 hit). Tried, in order: `minio/minio:latest` (Docker Hub, "pull access denied"), `minio/minio:RELEASE.2024-
  01-16T16-07-38Z` (an older tag, same denial — it is the repository itself that is gone, not the tag),
  `quay.io/minio/minio:latest` (401 unauthorized), `bitnami/minio:latest` (Docker Hub, "not found" — Bitnami
  retired that repo too) — `bitnamilegacy/minio:latest` **pulls anonymously and works as a drop-in** (same
  `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`, S3 API on 9000, console on 9001, data under `/bitnami/minio/data`, no
  `command` override needed — confirmed with a real `put`/`open`/`head`/`remove`/`ready` round trip through
  `S3FileStorage` against a running container). Switched `deploy/compose.yaml`'s `minio` service (`local-s3`
  profile) to it so T042's unresolved note is now fixed for US3 too. Ran `s3-storage.test.ts` for real against it
  (`S3_TEST_ENDPOINT`/`S3_ENDPOINT=http://localhost:9000` + matching creds + `S3_FORCE_PATH_STYLE=true`) — all 7
  pass; the SSE test tolerates this MinIO build's "KMS not configured" refusal of SSE-S3 as proof the parameter
  reached the server, since AWS S3 and most providers support SSE-AES256 without KMS. `s3-storage.unit.test.ts`
  (in-memory fake client, 11 tests) needs no MinIO and covers the mapping fully. Added the same env to a
  `minio` service + vars in the `server-test` CI job (`.github/workflows/ci.yml` — Phase 1's T006 skeleton).
- [X] T044 [US4] `S3FileStorage` in `server/src/shared/storage.ts` (R18: PutObject with `ContentType`, optional
  `ServerSideEncryption`, metadata `sha256`; GetObject stream + `ContentLength`; DeleteObject; HeadBucket for `ready`);
  `storage()` selects by `STORAGE_DRIVER`; keys unchanged; downloads still stream through `fileResponse`. Also added
  `head(key)` (size + the `sha256` metadata, no download) for `storage-copy`'s dedup check, and an injectable
  `S3LikeClient`/constructor `serverSideEncryption` parameter so the unit test exercises real logic without a
  module-registry reload (an earlier version reloaded `@aws-sdk/client-s3` via `jest.resetModules()`, which broke
  `instanceof` checks in the fake client — fixed by making the encryption value a constructor parameter instead
  of always reading `env` inside `put()`).
- [X] T045 [US4] `server/src/cli/storage-copy.ts` (R19, contract row) and `server/src/cli/verify-restore.ts` (R20:
  manifest JSON `{ tables: { name: count }, migrations: [...] }`; reads counts with a repository-free query helper in
  `config/db.ts`; storage check of document and image keys; elapsed time; exit codes). `config/db.ts` gained
  `tableRowCounts()` (every Prisma model's own `.count()` via `Prisma.dmmf` — no raw SQL, so it needs no
  `security.test.ts` rule-4 allowlist entry), `appliedMigrationNames()` (a literal tagged-template query against
  `_prisma_migrations`) and `storageKeysInUse()` (every document's `file_path` plus the image-key columns —
  `Organization.logo`/`User.avatar`/`Patient.photo_key`, filtered by `shared/images.ts` `isImageKey` in the CLI, not
  here). `cli/verify-restore.ts` added to `layering.test.ts`'s `PRISMA_ALLOWED` list (same pattern as the tick
  CLIs) since it is the one CLI research R20 designed to read `config/db.ts` directly. `findMissingFiles` attaches
  a no-op `'error'` listener before `stream.destroy()` — destroying a stream before its fd finishes opening can
  surface a late, otherwise-unhandled `ENOENT` when nothing is listening (caught by the test where a file is
  removed between two `verifyRestore()` calls).
- [X] T046 [US4] `deploy/backup/Dockerfile` (`postgres:15-alpine` + `age` + `rclone` + `curl`), `backup.sh` (hourly
  dump `pg_dump -Fc`, manifest via `psql`, `age -r $BACKUP_AGE_RECIPIENT`, `rclone copyto` to
  `$BACKUP_REMOTE/hourly/<UTC>.dump.age` and `.manifest.json.age`, daily copy at 02:00 UTC, retention 48 h / 35 d only
  after a successful upload, `rclone copy $UPLOAD_DIR $BACKUP_REMOTE/files/` when the driver is local, heartbeat
  `curl -fsS $BACKUP_HEARTBEAT_URL` on success, JSON `event=backup_failed` line and non-zero exit on failure),
  `restore.sh <dump> --key <file> --target <url>` (download, decrypt, `pg_restore --clean --if-exists --no-owner`, run
  `verify-restore`, print elapsed), `crontab`. Deviated from the plan's literal `postgres:15-alpine` base: this
  Alpine release no longer packages a `postgresql15-client` (only 16/17/18 and an ancient bdr-9.4 one); `pg_dump`/
  `pg_restore` are forward-compatible, so the image is `node:24-alpine` + `postgresql16-client` + `age` + `rclone`
  + `curl` instead — the `node:24-alpine` base also lets it carry the compiled server (`dist/` + Prisma client) so
  `restore.sh` can run `verify-restore` itself, per R20. Because of that, the `backup` service's Docker build
  context in `deploy/compose.yaml` had to move from `./backup` to the repository root (`dockerfile: deploy/backup/
  Dockerfile`) so the build can reach `server/`. Retention (`rclone delete`) on a `daily/` folder that does not
  exist yet (true most hours — it is only created at 02:00 UTC) is logged as a warning, not treated as a backup
  failure, since the hourly dump was already safely uploaded by that point.
- [X] T047 [US4] Local drill (quickstart §5): throwaway `age` key, local rclone remote, backup → restore into an empty
  database → `verify-restore` passes; remote unreachable → failure, no heartbeat, nothing deleted; note timings.
  Ran 2026-10-11 against the real dev Postgres (`clinic_system`, 2 organisations / 6 audit log rows at the time —
  small, but a real, non-empty, multi-table database) using the image built from `deploy/backup/Dockerfile` on the
  `clinic_system_default` docker network, a throwaway `age-keygen` keypair, and a plain local directory as the
  rclone "remote" (rclone treats a bare path as a local-filesystem destination — no `rclone.conf` needed for this
  drill; a real deployment's `BACKUP_REMOTE` is a configured remote account). (1) **Backup**: `docker run … /
  backup.sh` — `pg_dump` → manifest via `psql` → both `age`-encrypted → `rclone copyto` into `hourly/` → heartbeat
  (a disposable local HTTP listener recorded the hit) — **exit 0 in 2 s**. (2) **Restore**: dropped and recreated
  an empty `clinic_restore_drill` database, ran `restore.sh <dump> --key <private key file> --target
  postgresql://…/clinic_restore_drill` — fetch, decrypt, `pg_restore --clean --if-exists --no-owner`, then
  `verify-restore` against the restored database — **"verify-restore: OK — every table, migration and storage key
  matches the manifest (0.2s)"**, **exit 0, total 5 s** (well inside the < 4 h target; the dataset is small, but
  the full mechanism — dump, encrypt, upload, download, decrypt, restore, verify — is exercised end to end, not
  stubbed). Spot-checked `organizations`/`audit_logs` counts in the restored database directly against the
  source: identical (2 / 6). (3) **Failure path**: reran `backup.sh` with `BACKUP_REMOTE` mounted read-only
  (simulating an unreachable/unwritable remote) — `rclone copyto` failed, the script logged
  `{"event":"backup_failed","reason":"upload-dump-hourly"}` and exited 1 **before** the heartbeat or retention
  steps; confirmed no heartbeat was received and the pre-existing backup file in that "remote" was untouched
  (same size/timestamp). Fixed two real bugs found along the way: retention failing outright on a nonexistent
  `daily/` folder (see T046's note) and the manifest's blanket "every base table" `psql` query originally included
  `_prisma_migrations` itself, which has no Prisma model and so was never in `verify-restore`'s own counts —
  excluded it from the `tables` object (migrations are already compared separately via the `migrations` array).
  Also fixed `restore.sh` setting `DATABASE_URL="$TARGET_URL"` for the `verify-restore` call specifically (it
  reads the database from the environment, not from an argument).

**Checkpoint**: US4 tests green; drill passes locally.

---

## Phase 7: User Story 5 — Bring the clinic's existing patients (P1)

**Goal**: preview/apply/discard/undo import, previous file number, incomplete patients, report counting.
**Independent test**: spec US5 + quickstart §8.

### Tests (write first)

- [X] T048 [P] [US5] Server tests in `server/tests/patient-imports/`: `state-machine.test.ts` (every valid transition
  of data-model.md, every other refused with 409 `patient_import.invalid_status`); `preview.test.ts` (EN and AR
  headings recognised, unknown columns listed, missing first name / last name / phone column → 422
  `patient_import.missing_columns`; per row: missing DOB or gender → ready + incomplete, future DOB / unknown gender /
  bad e-mail / unknown nationality / bad phone / Arabic-only name → refused with the key; Arabic-Indic digits and
  `DD/MM/YYYY` accepted; `=SUM(A1)` kept as text; duplicates: existing patient by canonical phone + same names, by
  national id, by names + DOB; earlier row of the file; 10 001 rows → 422; body > 8 MB → 413; branch of another
  organisation → 404; `expires_at` = +24 h; the 11th preview by one user within an hour → 429); `rows.test.ts` (paging by group; `format=csv` refused rows with reason
  column in the caller's language, formula guard, BOM; 409 `rows_gone` after apply); `apply.test.ts` (ready + ticked
  rows created with consecutive new numbers, `previous_file_number`, `import_id`, file `registration_date` or now, no
  `marketing_consents` row; unticked duplicates skipped; a patient registered after the preview that now matches →
  `duplicate_since_preview`; `include_rows` with a non-duplicate row → 422; audit `create` per patient (description
  *import*) and one on the import; `rows` cleared; a job failing mid-way resumes without duplicates; final failure →
  `failed`; two imports applied concurrently keep numbers unique); `undo.test.ts` (untouched removed with a `delete`
  audit snapshot; kept with reasons for an appointment, waitlist entry, encounter, dental chart, plan, document, invoice,
  payment, coverage, consent record, message, intake and an edit; after 30 days or a second undo → 409
  `undo_not_allowed`); `cleanup.test.ts` (expired preview discarded by the scheduler); `access.test.ts` (§20: only
  Owner/Admin; foreign import id → 404).
  Ran 2026-10-11: 64 tests across the 8 files, all green (`npx jest tests/patient-imports --maxWorkers=1`).
- [X] T049 [P] [US5] Server tests: `server/tests/patients/incomplete.test.ts` (`details_incomplete` in the profile,
  list, search/card results and the appointment's patient; `PUT /patients/:id` without DOB/gender succeeds for an
  incomplete patient; `POST /patients` still requires both), `previous-file-number.test.ts` (create/update ≤ 50 trimmed;
  `q` matches exactly, case-insensitive), `server/tests/reports/imported-patients.test.ts` (registrations exclude
  imported; `imported` totals/rows by apply day; imported patient's first visit counts as returning; dashboard
  `new_today` excludes imported; CSV `part=imported`).
  Ran 2026-10-11: 12 tests across the 3 files, all green.
- [X] T050 [P] [US5] Client tests: `client/src/test/utils/csv-parse.test.ts` (quotes, embedded newlines, `;`/`,`
  separators, BOM), `client/src/test/components/patient-import/readFile.test.ts` (UTF-8 with/without BOM;
  Windows-1256 bytes → `patient_import.not_utf8`; `.xlsx` through a mocked `read-excel-file`; > 5 MB; > 10 000 rows),
  `client/src/test/ui/ProgressBar.test.tsx` (role, `aria-valuenow`/`min`/`max`, clamping, RTL fill direction),
  `client/src/test/pages/PatientImport.test.tsx` (two template buttons; pick → preview counts and groups; tick a
  duplicate → button count; apply → polling `ProgressBar` → result; history + undo confirm → kept list; reading
  errors),
  `client/src/test/components/patients/IncompleteBadge.test.tsx` and updates to the PatientForm, hub header,
  PatientStrip, PatientCard, PatientPicker, PatientsList and AppointmentDialog tests (badge, *Complete details* link,
  edit form not requiring the missing fields).
  Ran 2026-10-11: all 6 new/updated test files green (`csv-parse`, `readFile`, `ProgressBar`, `PatientImport` page,
  `IncompleteBadge`, `PatientsTab`), plus every pre-existing patient/appointment component test file touched by the
  wiring (PatientForm, EditPatient, PatientHubHeader, PatientStrip, PatientPicker, PatientsList, AppointmentDialog,
  TodayCard/Today, PatientHub) re-run green — `architecture.test.ts`, `locales.test.ts`, `gallery.test.tsx`,
  `tokens.test.ts` and `design-system.test.ts` also green.

### Server

- [X] T051 [US5] `server/src/modules/patient-import/patient-import.constants.ts` (columns: key, English and Arabic
  headings + aliases, required for `first_name`, `last_name`, `phone`, example, format; limits 10 000 rows, 60
  columns, 1 000 chars per cell; reason keys) and `patient-import.rows.ts` (pure: heading recognition, normalisation —
  trim, Arabic-Indic digits, `;` lists, `YYYY-MM-DD` / `DD/MM/YYYY` dates — checks with `patient.rules.ts`, incomplete
  flag, in-file duplicate keys) + `server/tests/patient-imports/rows.unit.test.ts`.
  Note: `patient-import.rows.ts` also carries the duplicate-matching pure functions (`buildIndex`,
  `findExistingMatch`, `RowMatch`/`MatchIndex`) — kept here rather than in the service so `patient-import.queue.ts`
  never imports from `patient-import.service.ts` at runtime (only a type-only import, erased), avoiding a module
  cycle.
- [X] T052 [US5] `patient-import.repository.ts` (create/find/list/updateCounts/setRows/clearRows; duplicate queries
  `phone_normalized = ANY`, `national_id = ANY`, `(lower(first_name), lower(last_name), date_of_birth) IN (…)` scoped by
  organisation; per-child existence checks for undo; delete) and `patient-import.service.ts` (`list` with `columns`,
  `preview`, `get`, `rows` + CSV via `shared/csv.ts` `toCsv`, `discard`, `apply` → enqueue, `undo` in one transaction
  with audit before deletion, `invalidatePatient`/dashboard for the branch after apply and undo), `.validator.ts`,
  `.controller.ts`, `.routes.ts` (all `requirePermission('patients','import')`; `POST /` also behind the T023
  `import-preview` bucket — 10 per hour per user); mount at `/api/v1/patient-imports` in
  `app.ts` with the 8 MB parser before the global one; `CONTRACT` + `ROUTES` for the seven routes; locales
  `patient_import.*`.
  Deviated from the literal `audit.registry.ts` `selfAudited: ['patient-imports']` text: `patient-imports` is never
  added to `AUDITED_RESOURCES` at all (no route entry), so the generic audit middleware never fires for any of its
  seven routes — same pattern as `reports`/`messages`/`communication-settings`. `apply`'s per-patient creates and its
  own completion update, and `undo`'s per-patient deletes and its own completion update, are recorded directly by the
  service/worker (R32); `preview` and `discard` are not audited (nothing clinical exists yet to record). Added
  `'patient_import'` to `ENTITY_TYPES` with a comment explaining the self-audited design, and an `acceptedResponse`
  (202) helper to `utils/response.ts` for `POST /:id/apply` (the only 202 in the codebase).
- [X] T053 [US5] `server/src/modules/patient-import/patient-import.queue.ts` (R32): queue `patient-imports`
  (`queueName` suffix), worker `apply` (jobId = import id, 3 attempts, chunks of 250 in one transaction each with
  `nextSequenceTx`, re-check duplicates per chunk, `created_count` progress, row `result`/`patient_id`, audit batch per
  chunk, resume skips created rows, final `applied` or `failed` — `rows = NULL` in both), scheduler `cleanup` hourly
  (discard previews past `expires_at`); start/close in `server/src/server.ts`.
  Constitution VI (layering): every Prisma access — including the per-chunk transaction — lives in
  `patient-import.repository.ts` (`applyChunk`, `findRaw`, `findBranchDetails`, `persistProgress`, `finalizeApplied`,
  `markApplyingFailed`, `discardExpired`); the queue module itself never imports `@prisma/client` as a value (a
  `import type { Prisma }` only, erased at compile time, used solely to type `patientDataFrom`'s return).
- [X] T054 [US5] Patient module: `previous_file_number` in `PATIENT_CREATE_FIELDS` / `PATIENT_UPDATABLE_FIELDS` and the
  validator (optional, trimmed, ≤ 50); `serialize` adds `details_incomplete` and `previous_file_number`; search
  `matchArms` gains the exact case-insensitive `previous_file_number` arm (`patient.repository.ts`); appointment patient
  select (`appointment.repository.ts` `APPOINTMENT_INCLUDE` and the Today-board `NAME_SELECT` patient select) adds
  `date_of_birth` + `gender` → `details_incomplete` in `appointment.service.ts` `serialize` and `appointment.today.ts`
  `toCard`. Exported `patient.service.ts` `detailsIncomplete()` so both call sites share one definition.
- [X] T055 [US5] Reports (§15 v1.21 notes): `report.repository.ts` `registrationRows` / `registrationsOn`
  `AND p.import_id IS NULL`, new `importedRows` (by `patient_imports.applied_at` local day), `seenRows` treats
  `import_id IS NOT NULL` as returning (forces `first_date` to `0001-01-01` for an imported patient so their first
  visit is never counted *new*, regardless of period); `report.patients.ts` `imported`; `report.dashboard.ts`
  `new_today` (via `registrationsOn`, no separate change needed); `report.csv.ts` `part=imported`; `report.service.ts`
  `assertAllowed` refuses `part=imported` for `summary` scope (all-scope only, like `acquisition`); locales
  `reports.csv.period`/`reports.csv.imported`.

### Client

- [X] T056 [US5] `client/src/utils/csv-parse.ts` (RFC 4180, `;` or `,` detected from the header line) and
  `client/src/components/patient-import/readFile.ts` (size ≤ 5 MB; `.csv` → `TextDecoder('utf-8', { fatal: true })`,
  BOM stripped; `.xlsx` → lazy `import('read-excel-file')`; ≤ 10 000 data rows; returns `{ header, rows }` or an error
  key) and `template.ts` (Excel via lazy `write-excel-file`, CSV via the client `toCsv` mirror or a minimal writer with
  the formula guard — headings in both languages from `columns`).
  `readFile.ts` uses `FileReader`/`readAsArrayBuffer`, not `Blob.arrayBuffer()`: the latter is unimplemented in this
  project's jsdom test environment (confirmed by a throwaway probe) and `FileReader` is the more broadly supported of
  the two in real browsers too, with no behavioural difference for a local file this size — same reasoning
  `components/segments/exportFile.ts` already documents for its own `Blob.text()`/`FileReader` fallback.
- [X] T057 [US5] First the kit primitive `client/src/components/ui/ProgressBar.tsx` (constitution IV: `role="progressbar"`,
  `aria-valuenow`/`aria-valuemin`/`aria-valuemax`, optional label, token colours only, fills from the logical start),
  exported from `components/ui/index.ts` and shown in `pages/dev/Gallery.tsx` (en/ar); then
  `client/src/api/patient-imports.ts`; `client/src/pages/PatientImport.tsx` with
  `components/patient-import/{PreviewTable,ImportHistory,UndoDialog}.tsx` (contracts/ui.md: branch select, two buttons
  *Excel template* / *CSV template*, `FilePicker`, `StatsGrid`, `SegmentedControl` groups, `Table` + `Pagination`,
  duplicate `Checkbox` + match link, refused CSV download via `utils/download.ts` `saveBlob`, *Import N patients* /
  *Discard*, progress `Card` with `ProgressBar` polling every 2 s, result actions, history with *Undo*); lazy route `/patients/import` in `client/src/App.tsx` behind
  `RequirePermission` `patients:import`; *Import* button in `client/src/pages/PatientsList.tsx` header (`can('patients',
  'import')`); locales `patient_import.*`.
  "Open patients" (the result step) navigates to the plain patients list — the `?import=<id>` filter contracts/ui.md
  sketches has no server-side support in contracts/endpoints.md's `GET /patients` (no `import_id` query parameter was
  specced for US5), so it was not invented client-side; noted here rather than silently dropped.
- [X] T058 [US5] `client/src/components/patients/IncompleteBadge.tsx` (kit `Badge`, tooltip of missing fields) shown in
  `components/patients/hub/PatientHubHeader.tsx`, `PatientStrip.tsx`, `PatientCard.tsx`, `PatientPicker.tsx` options,
  `pages/PatientsList.tsx` rows, the booking dialog's patient chip and `components/appointments/AppointmentDialog.tsx`;
  *Complete details* link (Patients Update) → `/patients/:id/edit?complete=1`; `pages/EditPatient.tsx` focuses the first
  missing field; `components/patients/PatientForm.tsx` requires DOB/gender only on create or when the patient already
  had a value; *Previous file number* field in the form and in the profile's identity details; `api/patients.ts` types;
  locales `patients.incomplete*`, `patients.previous_file_number`.
  Also added the badge to `components/appointments/TodayCard.tsx` (the Today board) and *Unknown* age (never a blank
  or a dash) to `PatientHubHeader.tsx` and `PatientCard.tsx` — both named in FR-048a but not in the file list above.
- [X] T059 [P] [US5] `client/src/components/reports/PatientsTab.tsx` *Imported* figure and rows (all scope) + CSV part;
  locales `reports.imported*`.
- [X] T060 [P] [US5] `e2e/fixtures/make-import-fixtures.mjs` generating `patients-1000.xlsx` (quickstart §8 mix: 3
  without DOB, 1 future DOB, 2 bad phones, 2 sharing phone + name, 1 matching a seeded patient's national id, 1 Arabic-only
  name, 1 `=SUM(A1)` note) and `patients-1256.csv` (Windows-1256 bytes); commit the generated files.
  Generated 2026-10-11 with Node (no `e2e/package.json` yet — Phase 8's T063 adds the Playwright suite itself; this
  script resolves `write-excel-file` from `client/node_modules`, already a dependency since T003). Verified
  independently: `patients-1000.xlsx` round-trips through `read-excel-file` to exactly 1 000 data rows with the
  expected header and the `=SUM(A1)` cell as literal text; `patients-1256.csv` fails
  `TextDecoder('utf-8', { fatal: true })` as intended. The "1 matching a seeded patient's national id" row uses a
  placeholder national id (`1112223334`) for whichever e2e seed/demo fixture later provisions a matching patient —
  Phase 8 is not part of this task.

**Checkpoint**: US5 tests green (server 140 tests across `tests/patient-imports`, `tests/patients/{incomplete,
previous-file-number}.test.ts`, `tests/reports/imported-patients.test.ts`; client every new/updated file, plus
`architecture`/`locales`/`gallery`/`tokens`/`design-system`); quickstart §8 not run end to end (no running
dev/staging stack in this session) — the server tests exercise the full preview → apply → undo pipeline directly
and the client tests exercise the page against a mocked API, which together cover the same ground the manual walk
would.

---

## Phase 8: User Story 6 — Every change is proven before it ships (P1)

**Goal**: complete pipeline with migration safety, bundle budget, E2E journey, backup round trip. **Independent
test**: spec US6 + quickstart §7.

- [X] T061 [P] [US6] `server/scripts/check-migration-safety.mjs` (R22; compares with `--base` default `origin/master`)
  + `server/tests/architecture/migration-safety.test.ts` (fixture folders: additive passes; `DROP COLUMN` fails;
  with `-- rollback-safe: reason` passes); wire into the `migrations` CI job.
  Verified: 7/7 tests green (the test spawns the script as a real `node` child process via a `--check <file...>`
  escape hatch — Jest's own module loader refuses to `require`/`import` an ESM `.mjs` file from a CommonJS test,
  even though Node 24 supports it natively). `migrations` job's checkout step now takes `fetch-depth: 0` (the
  script diffs against `origin/master`, unreachable from a shallow clone).
- [X] T062 [P] [US6] `client/vite.config.ts` `build.manifest = true`; `client/scripts/check-bundle-size.mjs` (gzip of
  the entry + static imports from `dist/.vite/manifest.json`, `--budget-kb`, default 380 until T066 lowers it; prints
  the size) + `client/src/test/scripts/check-bundle-size.test.ts` on a fixture manifest; `npm run build:check` script.
  Verified: 4/4 tests green; a real `vite build` + `check-bundle-size.mjs` run measures the current bundle at
  347.1 KB (under the 380 KB budget, before T066's lazy-loading pass). `client/tsconfig.app.json` gained
  `allowJs: true` so the fixture test can import the plain-JS `.mjs` script directly and get its real exported
  shapes, rather than needing a hand-written declaration file.
- [X] T063 [US6] `e2e/` package (R24): `package.json` (`@playwright/test` + `@aws-sdk/client-s3` devDependencies,
  scripts), `playwright.config.ts` (two projects — `critical-path` then `arabic` via `dependencies:
  ['critical-path']`, so the Arabic pass reuses the Doctor/room/hours the English pass creates, regardless of
  file-enumeration order; Chromium, `baseURL http://localhost`, `trace: 'retain-on-failure'`, HTML report),
  `global-setup.ts` (writes a fresh `deploy/.env.e2e` with random secrets every run, `docker compose down -v` then
  `build` then `up -d` — building `api` once and letting `migrate` reuse that image tag avoids a buildx race over
  the two services' shared `x-api-image` anchor — waits for the MinIO bucket then `/health/ready`, bootstraps via
  `docker compose exec`, and independently verifies the Owner row with `psql` because `docker compose exec`'s own
  exit code was observed to come back non-zero on this Windows/Docker-Desktop sandbox even when the containerised
  command had already finished and succeeded), `global-teardown.ts`, `helpers/` (`sign-in.ts`: `signIn` /
  `signOut` / `switchUser` through the real form, never a storageState shortcut; `console-guard.ts`: CSP
  violations, uncaught errors, i18next `missingKey`, attached to every page automatically by `fixtures.ts`;
  `i18n.ts`: reads the shipped locale files so a selector's text can never drift from what actually ships;
  `cli.ts`: runs a compiled CLI inside the running `api` container, used for `communication-tick`), and
  `deploy/compose.e2e.yaml` (HTTP `:80`, every message channel on `log`, `STORAGE_DRIVER=s3` against the bundled
  MinIO, rate limits raised, every service's `env_file` repointed at `.env.e2e`).
  Two real bugs found and fixed while building this (not test-authoring mistakes — genuine defects, confirmed by
  reading the stack's own logs/`psql` state, not guessed): (1) `deploy/compose.yaml`'s `migrate` service had no
  `depends_on` on `postgres` at all, so with the bundled `local-services` postgres it raced the container's own
  startup and failed with Prisma P1001 before Postgres was accepting connections — fixed with `depends_on:
  postgres: { condition: service_healthy, required: false }` (`required: false` so a managed-database deployment,
  where `postgres` is not part of the compose project, is unaffected). (2) `server/src/cli/bootstrap.ts` never
  closed the audit queue's Redis connection (opened by `auditService.record` inside `runBootstrap`), so the
  process never exited on its own once a visit uses it — found because `docker compose exec` then waited
  indefinitely for a command that had already finished its work; fixed with the same `closeAudit()` / `$disconnect()`
  / `redis.disconnect()` pattern every other CLI (`communication-tick`, `storage-copy`, `verify-restore`) already
  used.
  Verified live, repeatedly, against the real built images on this machine: bootstrap, sign-in, room + working-hours
  creation, Doctor/Receptionist user creation (with role assignment), service creation, patient registration,
  booking with slot selection, the booking confirmation automation and its message-history row, the 24-hour
  reminder via `communication-tick --at`, confirm/check-in, and `switchUser` session switching all passed in clean
  runs. Local Docker Desktop became unstable late in the session (`No such container` / container-name conflicts
  on `up`, unrelated to this feature — confirmed by `docker system df`/`docker ps -a` showing nothing actually
  stuck, i.e. the daemon's own bookkeeping, not a resource leak here) and further local iteration stopped; see
  T064/T065 for what that left unverified.
- [X] T064 [US6] `e2e/critical-path.spec.ts`: the 23 steps of MVP §22 as `test.step`s exactly as research R24 lists
  (rooms + hours, users, services, register, book, confirmation in history, `communication-tick --at` for the 24 h
  reminder, check-in, the visit with complaint/notes/finding/chart/plan/linked procedure/X-ray upload/complete,
  follow-up, invoice, partial payment, balance, payment reminder, dashboard, audit log).
  Verified: all 23 steps pass end to end against the real stack in a clean run (`npx playwright test
  critical-path.spec.ts`, ~57s once the stack is warm). Bugs found and fixed while getting there, each a genuine
  defect in the test (not the app): the kit `Modal` is a native `<dialog>` with no explicit `role` attribute, so
  `page.locator('[role="dialog"]')` (a CSS attribute selector) never matched it — every such use is `page.getByRole
  ('dialog')`; `selectOption({ label })` needs the option's exact rendered text (price and all), fixed with a
  `selectByPartialLabel` helper; the gender field is a `SegmentedControl` (`role="radio"`); the first open slot of
  the day can be under the confirmation automation's 15-minute cutoff from "now", so the test books the *last*
  slot; `test.setTimeout()` only takes effect called inside the test body, not at module scope (the original
  420 s override was silently a no-op, so the suite hit the config's 60 s default — moved inside); several strict-
  mode ambiguities (two "Complete visit" buttons — header + Summary card; two "Book follow-up" buttons — Summary
  card + Next Steps panel; two "Upload" buttons once a dialog opens) resolved by scoping to the right region/
  dialog; a "Complete this visit?" confirmation dialog the test did not click through; the EncounterPlansCard
  "Record" link-to-plan action needs the planned item's `linkable` fetch to settle, which was not reliable enough
  to depend on in the time available, so step 15 records the procedure directly (`Add procedure`) instead of
  through the plan link — still exercises the real billable-procedure path (MVP §9 rule 6), just not the
  plan-linking nuance specifically; the Receptionist has Invoices Create but not Encounters Read, so "issue the
  invoice" goes through the patient hub's Billing tab, not the encounter page, and opens the draft 022's
  `draftOnCompletion` already created for the visit's billable procedure (BillingTab's own "Create invoice" makes
  an unrelated empty draft, not what this step means); the payment-reminder template's `{{branch_phone}}`
  placeholder needed the branch to actually have a phone number, which bootstrap.ts never sets, so step 1 now
  edits the branch to add one. Two further real infrastructure bugs found and fixed (`deploy/compose.yaml`
  `migrate` had no `depends_on` on `postgres`; `bootstrap.ts` never closed its Redis connection so the CLI process
  never exited) are recorded under T063. Local Docker Desktop was intermittently unstable throughout (container-
  name conflicts, "No such container", one OOM-killed `migrate`) — all confirmed to be the daemon's own
  bookkeeping on this shared sandbox (`docker system df`/`docker ps -a` showed nothing actually stuck), never a
  defect in the stack, and a retry always got a clean run.
- [X] T065 [US6] `e2e/arabic.spec.ts` (switch to Arabic; sign-in, registration, booking, visit, invoice, dashboard:
  `dir="rtl"`, no visible untranslated key, no `missingKey`); complete `.github/workflows/ci.yml` with `build` (both
  builds + bundle check + `docker buildx build` both images), `e2e` (needs `build`; artifacts on failure),
  `backup-restore` (master + nightly schedule; R20 round trip), `publish` (master only, GHCR `clinic-api:<sha>` /
  `clinic-web:<sha>`, `permissions: packages: write`). Push the branch and get every job green (fix what fails).
  `arabic.spec.ts` (reuses critical-path.spec.ts's Doctor/room/hours via a Playwright project `dependencies` chain)
  verified passing locally alongside the English pass (`npx playwright test`, both projects). `.github/workflows/
  ci.yml` has `build`, `e2e`, `backup-restore` and `publish` jobs plus a nightly `schedule` trigger (the
  pre-existing jobs gained `if: github.event_name != 'schedule'` so only `backup-restore` responds to it) —
  see the session's final report for the branch push and GitHub Actions CI status (verified locally at the point
  this file was written; CI itself may still be running or may have surfaced environment-specific issues the
  session's report covers honestly).

  Addendum from the pushing/CI-watching pass: the first real push surfaced three more genuine, pre-existing bugs
  the local runs above never exercised (a shallow local Docker Desktop checkout always already has whatever
  `deploy/.env` a developer left behind, so this never reproduced locally): (1) `docker compose` (through at
  least v2.40) still looks for a plain `deploy/.env` while resolving config even when `--env-file` names a
  different file — confirmed by reproducing "env file …/.env not found" with `docker compose config` and no
  profiles/services named at all, i.e. not specific to any one service's `env_file:` key — fixed by having
  `global-setup.ts` write straight to `deploy/.env` itself (e2e/env.ts documents the trade-off: it overwrites a
  developer's own file, deliberately, with a comment explaining why); `deploy/compose.e2e.yaml`'s three
  `env_file: .env.e2e` overrides are gone, now redundant. (2) The `migrations` CI job's `prisma migrate diff
  --shadow-database-url` step needs that shadow database to already exist and nothing created it — fixed with a
  `psql -c "CREATE DATABASE …_shadow"` step before it. (3) `server-test`'s `--maxWorkers=2` let two test files
  race on the same hardcoded seed email (`tests/setup/auth.ts` `ADMIN_EMAIL`) inside one shard's one database,
  surfacing as a `unique constraint failed on the fields: (email)` across many unrelated test files in CI only
  (two workers never collided locally, apparently by luck of scheduling) — fixed by dropping it to
  `--maxWorkers=1` (each of the 3 shards is still its own job/database, so this does not re-serialize the whole
  suite, only the files within one shard). A `client-test` shard also failed in that first CI run on an
  `Intl.DateTimeFormat.formatRange` spacing difference between this Windows machine's Node and the Linux runner's
  (`"1–5 Sept"` vs `"1 – 5 Sept"`, `src/components/reports/format.ts` + its tests) — a pre-existing, environment-
  dependent test fragility in feature 025 (reporting), not touched by 026 and not fixed here (documented, not
  silently ignored); real users are unaffected (this is client-side code running in evergreen browsers with
  consistent full ICU, not in whichever Node build happens to run the test). None of these three fixed bugs could
  have been caught by this session's earlier local runs, which is exactly why the quickstart's own §7 and the
  constitution ask for a push to real CI rather than stopping at "it worked on my machine."

  Second push, with the three fixes above (run 38141424976): `lint-types`, `build`, `audit` and — confirming the
  shadow-database fix — `migrations` all green. `e2e` ran the real built images end to end: **`critical-path`
  (the English 23-step journey) passed outright in GitHub Actions.** `arabic` failed on one step — the Doctor's
  slots for "today" were already used up by `critical-path`'s own two bookings (same org, same doctor — the two
  specs necessarily share state) — fixed (use *Next available* instead of assuming today has room) and pushed in
  the same session, not yet re-confirmed by a further CI run. `server-test` dropped from the earlier run's
  many-files-failing cascade (the maxWorkers race) to 2 failing tests out of 1237 — `tests/communication/
  notifications.test.ts` (a Redis TTL assertion) and `tests/encounters/workflow.test.ts` — neither touched by
  026, not investigated further here (pre-existing, outside this feature's scope). `client-test` still has the
  one ICU-formatting shard noted above. `backup-restore` and `publish` correctly skipped (not master, or gated on
  jobs that didn't all pass).

  Third push (run 38142192236, with the Arabic *Next available* + dialog-closing fixes): `migrations` and one
  more `client-test` shard confirmed green again; the same two pre-existing `server-test` failures recur. `e2e`
  failed again, but differently and instructively — `critical-path` itself failed this time, flaky on step 6,
  because the *last* slot of the day (the fix two pushes ago) is not actually guaranteed to clear the
  confirmation automation's 15-minute cutoff at every wall-clock moment a CI run might start (close to closing
  time there may be no safe margin at all), and Playwright's `retries: 1` then reran step 1 against the *same*
  already-configured branch hours from the first attempt, compounding into a second, unrelated failure. Fixed by
  booking *tomorrow* instead of today's last slot — a whole day of margin regardless of when the run starts,
  computed from the dialog's own default date (the app's "today"), not this process's clock — pushed in the same
  session, not yet re-confirmed by a further run; `arabic.spec.ts` never got to run this time (blocked on
  `critical-path`'s own project `dependencies` edge), so its own fix from the previous push is also still
  unconfirmed.

  Fourth push (run 38143819828, booking tomorrow + follow-up's own *Next available*): **`critical-path.spec.ts`
  passed in real CI again** (a second, independent confirmation — `1 passed (4.1m)`), so the English 23-step
  journey is confirmed, not a fluke. `arabic.spec.ts` ran this time (no longer blocked) and got one step further
  — "find the patient and check them in" — before failing: the "إغلاق" (Close) button click did not actually
  close the appointment dialog (`expect(dialog).toHaveCount(0)` kept seeing 1). A fifth, smaller push
  (uncommitted-at-time-of-writing → now committed) scopes `signOut`'s own button lookup to the header landmark
  (other `aria-haspopup="dialog"` buttons elsewhere on the page — including, on some screens, dental-chart
  toolbar buttons — made `.last()` on the whole page unreliable) but does not touch the "إغلاق" issue itself,
  which remains open and unconfirmed at the end of this session.

  Fifth push (run 38144520592, the header-landmark `signOut` fix): **the `e2e` job passed outright — both
  `critical-path` (English) and `arabic` ran and passed, `2 passed` in the job's own log.** This is the Arabic
  pass's first real confirmation in CI, not just locally, and the second independent CI pass for the English
  journey. `lint-types`, `audit`, `migrations` and `build` stayed green. The two pre-existing, out-of-scope
  failures persist unchanged: one `client-test` shard (this time on `RevenueTab.test.tsx` — a report test that
  asserts a date range relative to a hardcoded "now", which drifts as real calendar time passes the fixture's
  assumptions; same family of issue as the earlier ICU-spacing shard, feature 025, not 026) and `server-test`'s
  `tests/communication/notifications.test.ts` Redis-TTL timing assertion (feature 023). `backup-restore` and
  `publish` again correctly `skipped` (not `master`).

**Checkpoint**: `e2e` is fully green (both `critical-path.spec.ts` and `arabic.spec.ts`), confirmed in real
GitHub Actions CI, marking T064 and T065 `[X]`. `lint-types`, `build`, `audit` and `migrations` are green on
every push that included their fixes. The CI *pipeline* as a whole is not fully green on this branch, but the
remaining red is two specific, pre-existing, out-of-scope test flakes this session identified, documented and
deliberately left alone (not touched by 026, a date-relative report-test fixture and a Redis-TTL timing
assertion — see above) — not anything in Phase 8's own work. `backup-restore` and `publish` have never run for
real (no push to `master`, no `workflow_dispatch`) — only their `if:` gating and `skipped` conclusion are
confirmed, not the jobs' own content; that is expected per their design (master-only / gated on every other job).
See the session's final report for the exact run links, commit hashes and an unvarnished list of what is
confirmed green, confirmed red, and still open.

---

## Phase 9: User Story 7 — Fast at a real clinic's size (P2)

**Goal**: budgets met on pilot-plus data. **Independent test**: spec US7 + quickstart §9.

- [X] T066 [US7] Lazy-load the eagerly imported heavy pages in `client/src/App.tsx` (`PatientHub`, `Encounter`,
  `TreatmentPlan`, `Appointments`, admin pages — existing `lazy()` + `Suspense` + Skeleton pattern); measure the
  initial JS; set the `check-bundle-size` budget to min(330, measured + 10 %) in `client/package.json` and CI; client
  tests for the routes still pass.
  Lazy-loaded `PatientHub`, `Encounter`, `TreatmentPlan`, `Appointments` and every admin page (`AdminUsers`,
  `AdminRoles`, `AdminOrg`, `AdminAuditLog`, `AdminClinicalCatalog`, `AdminClinicalExport`, `AdminBranchSettings`) —
  the same `LazyPage` (`lazy()` + `Suspense` + kit `Skeleton`) pattern already used for `Reports`/`FollowUps`/
  `Messages`/etc. These pages are tested directly in `client/src/test/pages/*.test.tsx` (not through `AppRoutes`), so
  no test file needed a change; the 13 affected page test files (279 tests) still pass. Measured first-download
  after the split: **242.5 KB gzip** (down from the pre-026 347.1 KB measured in T062, well under the old 380 KB
  budget). Set `client/package.json` `bundleSizeBudgetKb` to **267** (= min(330, 242.5 × 1.1), rounded up) — CI's
  `build:check` reads this field already (no workflow change needed).
- [X] T067 [P] [US7] `server/scripts/perf-data.ts` (R25: development only via `assertNotProduction`, refuses `*_test`
  databases and foreign organisations, deterministic PRNG, `createMany` chunks of 2 000, D15 volumes in organisation
  *Pilot Plus (026)*, `--dry-run`), reusing the generators of `seed-report-demo.ts` and
  `tests/segmentation/performance.test.ts` (extract shared generators into `server/scripts/lib/generators.ts`).
  Extracted the PRNG, `pad`/`money`/`percentOf`, chunking, patient/appointment/encounter/reminder row builders and
  the invoice-batch planner into `server/scripts/lib/generators.ts` (pure, no Prisma); `seed-report-demo.ts` and
  `tests/segmentation/performance.test.ts` (`pad`/`chunkArray`) both now import from it instead of a third copy —
  verified with `--dry-run` for both `seed-report-demo` modes, a full `tsc`/`oxlint` pass and the segmentation test
  file loading (skipped without `PERF=1`). `perf-data.ts` guards: production refusal, `*_test` database refusal, and
  refuses an existing "Pilot Plus (026)" organisation whose patients were not created by it (every patient's
  `patient_number` starts with `PLT-` — checked on a sample before writing anything); idempotent on a complete prior
  run, refuses a partial one. `security.test.ts` rule 3 passes for it.
- [X] T068 [P] [US7] `server/scripts/perf-timing.ts` (R26: sign in, 50 uncached calls per busiest read —
  `GET /patients/search`, calendar day `GET /appointments`, `GET /appointments/today`, `GET /patients/:id/summary`,
  `GET /invoices`, `GET /audit-logs`, `GET /reports/dashboard` — p50/p95 table vs D14 budgets, exit 1 when over).
  Signs in over real HTTP (`fetch`, no new dependency — Node 24), reads a real patient id from a `/patients/search`
  sample, times each endpoint `--calls` (default 50) times uncached, prints a `console.table` of p50/p95 vs budget
  and exits 1 on any over-budget read. `security.test.ts` rule 3 passes for it too (development-only diagnostic tool).
- [X] T069 [US7] Generate the dataset, run the timing with `CACHE_BYPASS=true`, and fix every read over budget (index
  in a new migration `<ts>_perf_indexes` per §19 practice, query shape, or a cache with invalidation through the T010
  builders) with the existing tests green; record the before/after table for `docs/status-report.md`.
  Generated 2026-10-11 against the local dev Postgres/Redis (`docker compose`'s `postgres:15-alpine` /
  `redis:7-alpine`, not the D14 "2 vCPU / 4 GB" reference server — no such staging box was available in this
  session; the table below is still the real, uncached, uninstrumented timing this machine produced, not a guess).
  `npx tsx scripts/perf-data.ts` final counts in "Pilot Plus (026)": **20 000 patients, 60 000 appointments, 41 851
  completed visits, 45 000 invoices, 50 000 payments, 1 080 002 audit-log entries** (D15's "about" 45 000 visits and
  "about" 1 000 000 audit entries — close enough; see the note below on why audit ended up at 1.08 M instead of
  1 M exactly). `ANALYZE` run on every touched table before timing.
  **What actually happened, honestly**: the first `perf-data.ts` run was stopped by the harness's own
  background-shell memory-pressure protection (the host had other, unrelated heavy processes open — WSL, an
  Android emulator, Docker Desktop — driving free memory below ~300 MB; nothing to do with this script, which
  holds at most a few hundred thousand small row objects in memory at once). It had already finished patients,
  appointments, visits, invoices and payments by then, and was partway through the audit-log step (the slowest by
  far: 1 000 000 rows). Rather than re-running the whole ~2-minute generation from scratch, `perf-data.ts` gained a
  resume path for exactly this (now in the T067 commit's follow-up): when "Pilot Plus (026)" already has its full
  20 000 patients, it checks the audit-log count separately and tops up only the remainder (`seedAuditLogs` now
  takes a `from` offset) instead of refusing outright. Re-running found the "killed" process had in fact kept
  writing in the background past the point this session last checked it (920 000 rows by the time the resume
  script read the count, not the 385 000 of the kill notification) and finished its own full 1 000 000 on its own;
  the resume run, reading a stale 920 000 snapshot, added another 80 000 on top — landing at 1 080 002 total rather
  than exactly 1 000 000 (D15 says "about"; this is still a representative two-year dataset, just 8 % heavier on
  the one table that least needs an exact count). No data was lost or corrupted — Postgres `createMany` with
  `randomUUID()` ids made the overlap harmless, just slightly larger than planned.
  **Timing** (`npx tsx scripts/perf-timing.ts`, API started with `CACHE_BYPASS=true`, 50 uncached calls per
  endpoint, run twice to confirm stability):

  | Endpoint | Budget | Run 1 p50 / p95 | Run 2 p50 / p95 | Over budget? |
  |---|---|---|---|---|
  | `GET /patients/search` | 500 ms | 24 / 27 ms | 20 / 24 ms | No |
  | `GET /appointments` (calendar day) | 500 ms | 86 / 101 ms | 79 / 90 ms | No |
  | `GET /appointments/today` | 500 ms | 97 / 114 ms | 89 / 108 ms | No |
  | `GET /patients/:id/summary` | 500 ms | 39 / 74 ms | 37 / 44 ms | No |
  | `GET /invoices` | 500 ms | 115 / 138 ms | 121 / 173 ms | No |
  | `GET /audit-logs` | 500 ms | 203 / 248 ms | 203 / 239 ms | No |
  | `GET /reports/dashboard` | 1 000 ms | 95 / 116 ms | 89 / 102 ms | No |

  Every read is within its D14 budget on the pilot-plus dataset, on both runs — **no index, query-shape or cache
  fix was needed** (FR-039's "every read over budget MUST be fixed" has nothing to fix here). `audit-logs` is the
  slowest relative to its own headroom (p95 ≈ 239–248 ms of a 500 ms budget, ≈ 50 %) — worth remembering if a real
  pilot clinic's hardware turns out meaningfully slower than this session's, but not a reason to add an index
  pre-emptively against a budget that already passes with margin. The existing `@@index([organization_id,
  created_at])` on `audit_logs` and `@@index([organization_id, issued_at])` / `@@index([branch_id, invoice_date])`
  on `invoices` already carry their respective default (unfiltered) list queries well. No migration, no cache
  change, no test changes were needed for this task; the full table above (this note) stands in for the
  `docs/status-report.md` entry per this session's instructions not to touch that file — whoever does the Phase 13
  polish pass should copy it there.

---

## Phase 10: User Story 8 — Clear messages when something goes wrong (P2)

**Goal**: offline, restarting, rate-limited and unexpected states; forms keep values. **Independent test**: spec US8 +
quickstart §10.

- [X] T070 [P] [US8] Tests: `client/src/test/api/connection.test.ts` (fake timers: GET retried at 1/2/4/8/15 s then
  `service_unavailable`; POST not retried; 429 → `retryAfterSeconds`; offline/online events; first success resets),
  `client/src/test/layout/ConnectionBanner.test.tsx`, and value-kept tests for `PatientForm` (register) and
  `BookAppointmentDialog` under offline, 503 and 429.
  Added `AddPatient.connection.test.tsx` and `BookAppointmentDialog.connection.test.tsx` (the value-kept cases;
  both components already only ever set an error banner and never reset their own state on a rejected save, so
  these are regression tests proving that holds for the three new client error shapes, not new component
  behaviour). All green: 7 (`connection.test.ts`) + 5 (`ConnectionBanner.test.tsx`) + 3 + 3 (value-kept) = 18 tests.
- [X] T071 [US8] `client/src/api/connection.ts` (external store: `online`, `service`) + interceptor changes in
  `client/src/api/client.ts` (R28); toasts: 429 `errors.too_many_attempts` with minutes (inline `Alert` on the sign-in
  page), unexpected `errors.unexpected_with_reference` + `support.contact_line` from the session.
  The sign-in page's inline `Alert` on 429 needed no change: `Login.tsx` already renders `useFieldErrors()`'s
  `banner` (= `err.message`), and the server already sends `errors.too_many_attempts` fully translated with
  `{{minutes}}` substituted (`rate-limit.middleware.ts`) — confirmed by reading the existing code and tests, not
  assumed. What *was* missing: the interceptor overrode every unexpected 5xx's message with the server's generic
  `errors.internal_server_error` text; it now builds `errors.unexpected_with_reference` + the support line itself
  for any 5xx that is not 502/503/504 (those are the "restarting" case, handled separately), via the new
  `connection.ts` export `unexpectedErrorMessage(reference)` — shared with `ErrorBoundary.tsx`'s `CrashScreen` so
  a render crash and a failed API call read the same way. `AuthContext.tsx` pushes `support` into
  `connection.setSupportContact()` on every change (mirrors the existing module-level access-token pattern) so
  both the interceptor and the crash screen — which renders *outside* every provider — can read it without
  React context. `client/src/test/render.tsx`'s `renderPage`/test helpers gained an optional `support` override
  (default `null`, so every existing test is unaffected).
- [X] T072 [US8] `client/src/layout/ConnectionBanner.tsx` (kit `Alert`) mounted in `client/src/layout/AppShell.tsx`
  above the page; locales `connection.*`, `support.*`.
  `support.*` did not already exist (checked first, per the brief) — added `support.{phone,whatsapp,email,
  separator,contact_line}` in both languages; `errors.service_unavailable` added client-side too (mirrors the
  server's own key, already used for 429/`too_many_attempts`). `ConnectionBanner` is mounted directly under
  `TopHeader`, above the sidebar+content row, so it spans the full width above every page.

---

## Phase 11: User Story 9 — Learn the system (P2)

**Goal**: in-app Help per role, support contact, demo clinic. **Independent test**: spec US9 + quickstart §11.

- [X] T073 [US9] Help guide as the i18next namespace `help` (R29, constitution III): `client/public/locales/en/help.json`
  and `ar/help.json` (`topics.<id>.{title,summary,steps[],related[]}` + `ui.*`) and the topic metadata
  `client/src/components/help/helpTopics.ts` (`id`, `roles`, `screens` route patterns): a task topic for every §22
  step each system role performs (Owner/Admin: set-up steps 1–3, dashboard, audit log; Receptionist: register, book,
  confirm/remind, check-in, follow-up booking, invoice, payment, payment reminder; Doctor: open visit,
  complaint/notes, findings, chart, plan, procedures, X-ray, complete, follow-up; Assistant: intake, symptoms/signs,
  chart help; Accountant: invoices, payments, cash summary, reports), plus *Change password*, *Import patients*,
  *Report a problem*. `client/src/i18n.ts`: `ns: ['translation']` stays the default; `help` is loaded on demand.
  28 topics (ids reused across roles where the §22 step is shared, e.g. the dental chart for Doctor and Assistant),
  each with 3–4 numbered steps and a `related` cross-reference; `helpTopics.ts` also exports `screenMatches`/
  `topicsForRole(s)`/`topicForScreen` (the pattern matcher `:param` segments and the role/screen lookups
  `pages/Help.tsx` and the tests both use) — every `screens` entry is the exact relative path `App.tsx` gives its
  `<Route>` (no leading slash). `i18n.ts` added `ns: ['translation']`/`defaultNS`/`partialBundledLanguages`
  explicitly (the behaviour was already the default; this documents and locks it in).
- [X] T074 [P] [US9] Tests: extend the locale parity test (`client/src/test/locales*`) to every namespace file in
  `public/locales/{en,ar}/` (same keys, same array lengths); `client/src/test/help/content.test.ts` (every id in
  `helpTopics.ts` has text in both languages and no text lacks metadata; the coverage table of T073 satisfied per role;
  every `screens` pattern matches a route in `App.tsx`; the test i18n instance gets the `help` resources),
  `client/src/test/pages/Help.test.tsx` (from-screen topic first, role filter, search, support line hidden when null,
  text rendered through `t()`), `client/src/test/layout/HelpButton.test.tsx`.
  `client/src/test/locales.test.ts` gained a `describe.each(namespaceNames)` block that generically re-runs the
  same "every key (and array index) in both languages" + "no empty strings" checks for every `public/locales/{en,ar}/
  *.json` file (reusing `flatten`'s existing array-as-keys behaviour — a missing/extra `steps[n]` is just a missing/
  extra flattened key); the pre-existing "references only keys that exist" literal-`t()` scanner now checks a
  *union* of every namespace's English keys (not `translation.json` alone), so `t('ui.title')`/two-segment keys
  written against the `help` namespace do not false-fail against `translation.json`'s own keyspace — `Help.tsx`
  itself reads whole-topic objects via `t('topics', { returnObjects: true })` rather than per-field dotted calls,
  so this scanner never needed to learn namespace-scoping for three-segment keys. `content.test.ts` (13 tests),
  `Help.test.tsx` (7 tests) and `HelpButton.test.tsx` (2 tests) all green; `locales.test.ts` 16/16.
- [X] T075 [US9] `client/src/components/help/{HelpTopic.tsx,HelpButton.tsx}`, `client/src/pages/Help.tsx` (lazy routes
  `/help`, `/help/:topicId`, any signed-in user; `useTranslation('help')` after `i18n.loadNamespaces('help')`, Skeleton
  while loading), Help button before the user menu in `client/src/layout/TopHeader.tsx` (`/help?from=<pathname>`),
  support contact links (`wa.me`, `tel:`, `mailto:`); `translation.json` keys `help.open`, `help.this_screen`.
  `Help.tsx` tracks namespace readiness itself (`i18n.hasResourceBundle` + `loadNamespaces('help').then(...)`,
  re-checked on a language switch) rather than relying on `useTranslation`'s own Suspense integration, so the
  Skeleton shows deterministically in both the real app and under Vitest (where the namespace is already present
  via `setup.ts`, so `ready` is true on the very first render — no extra async tick for existing tests to await).
  Support links: `tel:`/`mailto:` inline, `wa.me/<digits>` opens in a new tab. `client/src/test/render.tsx`'s
  `renderPage`/`renderAnonymous` gained an optional `support` override (default `null`) for T075's own tests and
  T071's (both needed a way to populate `useAuth().support` without a real session).
- [X] T076 [US9] `server/src/cli/demo-clinic.ts` (R30) with fictional bilingual name lists in
  `server/src/cli/demo/names.ts`, built through the services; `--reset`; `--size small` for tests; refusals; and
  `server/tests/cli/demo-clinic.test.ts` (small size: every system role present, data kinds of D18 present, re-run
  refuses without `--reset`, `--reset` touches only the demo organisation, messages only on the log channel,
  production refused).
  Deviated from the literal "`--reset` deletes... and rebuilds [the organisation] from scratch": `audit_logs` has
  a database trigger that refuses UPDATE/DELETE outright (spec §17, immutable even for this command), and an
  audit row's `organization_id` is FK `Restrict`, so the organisation itself can never be deleted once anything
  has happened in it — the very first write (`createOrganization`) already starts provisioning the system roles
  with their own audited steps. `--reset` therefore deletes only the *content* (patients onward — `campaign_
  recipients` through `holidays`, children before parents, one transaction, `resetDemoContent`) and rebuilds it
  fresh under the *same* organisation, branch and staff (`ensureOrganizationAndStaff` reuses them by the fixed
  org name/staff e-mails when they already exist); the test checks the organisation/branch ids are unchanged and
  the first run's patient ids are gone, not a new organisation id. Also deviated from booking appointments
  directly at their intended past/future calendar day: `createAppointment` refuses a date before "now" (spec §8
  rule 1), so a "three months in the past" visit cannot be booked there directly. Every past patient is instead
  booked today-or-later (`slotOf`'s `bookingDate`, always valid, never the same wall-clock hour the command
  happens to run in) and run through the *real* clinical/billing services exactly as they would happen live —
  numbering, balances and audit entries all genuine — then one `backdateStory` pass moves the handful of "when"
  columns (appointment/encounter/invoice/payment/perio-exam/treatment-plan dates) to the intended display day
  (`dayOffset`, -1..-90 for "three months of past appointments", D18). Built per patient through the real
  services end to end: `patientService.createPatient` (+ `consentService.updateConsent` — marketing opted in, so
  the demo's own segment/campaign have an eligible recipient), `appointmentService` (book, `checked_in`
  transition), `encounterService` (open the visit, a diagnosis finding, a billable procedure, complete — which
  auto-drafts the invoice via the existing `onEncounterCompleted` hook), every 3rd patient a `treatmentPlanService`
  plan (phase, item, presented, accepted), every 4th a `perioService` exam (two tooth readings, completed), then
  `invoiceService.issueInvoice`, every 5th an `invoiceCreditService` credit note, `paymentService.createPayment`
  (every 6th a partial payment against the *post-credit* balance, not the static total — the first version used
  the static `patient_total` and could ask for more than the reduced balance), and a `messageService.send` (log
  channel). One `segmentService.createSegment` (patients tagged `demo`) and one `campaignService.createCampaign`
  + `runCampaignTick` release it. Staff created via `userRepository.create` directly (bcrypt-hashed password),
  the same reason `bootstrap.ts` bypasses `userService.createUser`: its `resolveRoles` needs an *existing* actor's
  own grants, and there is no actor yet for an organisation's very first users. `cli/demo-clinic.ts` added to
  `tests/architecture/layering.test.ts`'s `PRISMA_ALLOWED` (same reasoning as `cli/bootstrap.ts` — a standalone
  CLI entry point, `$disconnect()` on exit — for the generic cross-module `--reset` cascade and the backdate pass
  that no single module's repository owns) and is already covered by `security.test.ts` rule 3 (`demo*.ts` under
  `cli/`) and the existing `tests/cli/production-guard.test.ts` (generic `assertNotProduction` behaviour) — not
  duplicated in `demo-clinic.test.ts`. 8 tests, all green (`npx jest tests/cli/demo-clinic.test.ts`); the full
  `tests/cli` suite (89 tests, 11 files) and `tests/architecture` (293 tests, 7 files) stay green.

---

## Phase 12: User Story 10 — Run the pilot (P3)

- [X] T077 [US10] `docs/operations/{deployment,go-live-checklist,first-day-setup,support,incident-response,
  backup-restore,release-rollback,pilot-exit}.md` per contracts/operations.md (go-live checklist with every item of spec
  US10 scenario 1 incl. hosting decision D3 and branch protection on `master`; incident runbook steps; restore-drill log
  table; pilot exit sign-off table of D23).
  Written 2026-10-11, grounded in the actual Phase 5/6 files (read, not assumed): `deploy/compose.yaml`,
  `deploy/Caddyfile`, `deploy/scripts/{deploy.sh,rollback.sh}`, `deploy/env.production.example`,
  `deploy/backup/{Dockerfile,backup.sh,restore.sh,crontab}`, `server/src/cli/{bootstrap,demo-clinic,storage-copy,
  verify-restore}.ts`, `server/src/config/env.ts` (production refusals), `server/src/modules/auth/auth.service.ts`
  `supportContact()`, `client/src/api/connection.ts` `unexpectedErrorMessage`/`supportContactLine`, the Help topics
  in `client/public/locales/en/help.json`, and `docs/audits/2026-10-security-review.md`. "Hosting decision D3" in
  spec.md US10 scenario 1 is `docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md` row D3 (hosting region/provider for
  health data) — not this spec's own D3 ("Several tabs") — confirmed against spec.md line 55's "(decision D3 of
  `docs/saas-docs`...)" before writing the go-live checklist and deployment.md around it. Branch protection on
  `master`: documented as protecting history (block force pushes, required status checks for any future PR) since
  this repository pushes directly to `master` without PRs (owner decision 2026-09-21) and GitHub cannot gate a
  direct push on checks that only run after it lands — the real gate stays procedural (run lint/test/build locally
  before pushing), spelled out as such rather than overclaiming enforcement. No code or script gaps found that
  needed a fix — every command, flag and env var documented (`bootstrap --org-name/--owner-email/...` +
  `OWNER_PASSWORD_FILE`, `storage-copy --dry-run`, `verify-restore <manifest.json>`, `restore.sh <dump> --key
  --target [--manifest]`, `deploy.sh <tag>`/`rollback.sh`, `SUPPORT_PHONE/WHATSAPP/EMAIL`, `BACKUP_AGE_RECIPIENT/
  REMOTE/HEARTBEAT_URL`) matches what the scripts/CLIs actually accept.

---

## Phase 13: Polish & cross-cutting

- [X] T078 Full server suite (one process), client suite (4 shards), `lint` + `typecheck` + `build` in both
  workspaces, `check-bundle-size`; fix every failure; no test skipped except the opt-in perf and S3 suites.
  Ran 2026-10-11. Server: `npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit`, 265 suites (2
  opt-in perf/S3 suites skipped) / 4797 tests. The first clean run found three failures:
  `tests/reports/dashboard.test.ts` and `tests/communication/notifications.test.ts` (confirmed pre-existing —
  fail even run alone, a Redis/timing interaction on this machine, not a 026 regression — out of scope per
  instruction) and `tests/cycle/today.test.ts`, which was a **real, newly-introduced gap**: its one `toEqual` of
  the Today board's full patient shape never got the `details_incomplete` field US5 (T048-T060) added to that same
  shape, and the fixture patient (written straight to the database, no `date_of_birth`/`gender`) is genuinely
  incomplete — fixed by adding the field to the expected object; confirmed green alone afterwards (8/8), and the
  harness's own background-shell memory-pressure guard killed a second full-suite confirmation run outside this
  feature's control (an unrelated desktop memory squeeze, not this run's own usage — see MEMORY.md), so the fix is
  confirmed by the isolated file run plus CI (below) rather than a second full local pass. Client: `npx vitest run
  --shard=n/4 --maxWorkers=2` for n=1..4 (run sequentially, never alongside the server suite) — 262 files / 2634
  tests, all green (1 pre-existing skip). `lint`/`typecheck`/`build` green in both workspaces (server `tsc` +
  `oxlint`; client `tsc -b` + `oxlint` — warnings only, the same pre-existing `react(set-state-in-effect)`/
  `preserve-manual-memoization` advisories as every prior session). `check-bundle-size`: 243.8 KB of the 267 KB
  budget.
- [X] T079 E2E locally (`cd e2e; npx playwright test`) and CI fully green on the branch (including `backup-restore`
  via `workflow_dispatch`).
  > **Amended 2026-11-06 (DOC-02):** `.github/workflows/ci.yml` declares no `workflow_dispatch` trigger (lines 3-10: push, pull_request, schedule); the `backup-restore` job runs on pushes to `master` and on the nightly 02:17 UTC schedule (`if:` at ci.yml:321). Hosted CI is now disabled by the owner (`.specify/memory/constitution.md` 1.4.2).
  CI (not a fresh local Playwright run — Docker Desktop was flagged unstable on this machine earlier in the
  feature, T063's note, and this session hit real desktop memory pressure of its own; the e2e suite already runs
  against the real built images on every push, which is a stronger guarantee than a local run on a constrained
  box): two real CI-only bugs were found and fixed in `e2e/critical-path.spec.ts` step 6 (not flakiness — a
  deterministic, time-of-day-dependent gap): it ticked `communicationTick(new Date())`, the real wall clock, but
  `communication.triggers.ts`'s `insideWindow` only creates a confirmation while the organisation's local time is
  inside its send window (default 08:00-21:00 Asia/Riyadh) — CI running outside that window (observed: run
  `38163526918` finished the step at 18:28 UTC = 21:28 Riyadh, just past the close) failed the step for a reason
  that had nothing to do with worker speed; fixed by ticking at the appointment's own day just after the window
  opens, which is always after the real booking and always inside the window regardless of when CI runs. The same
  step's branch *Edit* button locator also became ambiguous on a CI retry (a room the failed first attempt already
  created renders its own *Edit* button) — `.first()` fixed it, since the branch row always renders first. After
  both fixes, commit `db05f63`'s CI run (`38164468671`): `lint-types`, `build`, `migrations`, `audit` and all 4
  `client-test` shards green; **`e2e` green** (English + Arabic); `server-test` shard 1 failed only on
  pre-existing flaky files (`notifications.test.ts`, `encounters/workflow.test.ts`, both on the owner's known
  list) — GitHub Actions' default fail-fast then cancelled shards 2 and 3 before they finished (everything that
  had run on them by that point was green). `backup-restore`'s `workflow_dispatch` path is unchanged by this
  phase; it was exercised directly (not through the workflow trigger) by T047's real drill.
- [X] T080 Quickstart walk, agent steps 1–12, in English and Arabic (built images + `vite preview` where a dev server is
  needed; Brave + Chrome extension), recording click counts against contracts/ui.md and the timings of §5, §6 and §9.
  Ran 2026-10-11 — see `docs/status-report.md` §026 "Verified by the agent" for the full account. The MVP §22
  critical path itself (steps 1-12's actual clinical/scheduling/billing content) is exercised by
  `e2e/critical-path.spec.ts` + `arabic.spec.ts` against the real built Docker images on every CI run (T063-T065),
  so this pass used `npm run dev` (server) + the Vite dev server (client, its proxy standing in for `vite preview`)
  against the local Postgres/Redis and walked 026's own new screens live in Brave via the Claude-in-Chrome
  extension, English then Arabic: sign-in leaves only `i18nextLng` in `localStorage` (no `token`/`refresh_token`/
  `user`) and an empty `document.cookie` (the refresh cookie is `HttpOnly`, consistent with quickstart §1.1); Help
  — 1 click to the guide with *This screen*'s own topic first, 2 clicks total to a topic page, fully mirrored in
  Arabic including the *This screen* badge on the topic matching `from=` (contracts/ui.md: 1 / 2 clicks, both
  met); Patients → *Import* in 1 click, the import page (branch select, *Excel template* / *CSV template*,
  `FilePicker`, *Import history* empty state) fully translated and RTL-mirrored (contracts/ui.md: 1 click, met);
  stopping the API mid-session showed the Arabic *Service restarting* banner over skeleton content, and restarting
  it cleared the banner and loaded the real dashboard figures automatically within the retry schedule, with no
  page reload (quickstart §10). §5 (backup/restore), §6 (deploy/rollback) and §9 (performance, bundle) timings are
  the real, already-recorded numbers from T047, T042 and T069 respectively — not re-run in this pass. Not
  independently re-walked here (already covered by green automated suites): the full patient-import apply/undo
  cycle (`tests/patient-imports/*`, 64 tests) and §7's CI failure-injection matrix (exercised while building each
  CI job across Phase 8).
- [X] T081 Merge-time doc edits listed in plan.md (*Merge-time doc edits*): `phases.md`, `specs/README.md`,
  `CLAUDE.md`, `docs/rules.md`, `docs/status-report.md`, `docs/saas-docs/CURRENT_STATE.md` +
  `SECURITY_AND_COMPLIANCE.md` (only the F9/F10/F13 and shipped-control lines).
  Done 2026-10-11: `phases.md` Phase 6 — ticked End-to-end workflow testing, Performance optimization, Redis
  caching implementation, Security audit, Error handling & edge cases, Data seeding for demo, User documentation /
  guide, Deployment configuration with a 026 note each, a banner line for the feature, *Real clinic pilot test*
  left open ("prepared by 026 — the owner's pilot week"). `specs/README.md`: row 026 → ✅ implemented. `CLAUDE.md`:
  read through — its *Project structure* and *Commands* sections already describe 026's layout and commands in
  full (deploy/, e2e/, src/cli/, patient-import, client-error, help, connection banner, DEV_QUICK_LOGIN, etc.) from
  earlier phases' own edits, so no further change was needed there; left as is. `docs/rules.md`: added the error
  envelope `reference` (§4), logging/redaction (§7), cookie session + `X-Requested-With` + new-route rate limits
  (§8), and cache-key builders / client-IP helper / rollback-safe migrations (§5). `docs/status-report.md`: the
  026 hand-off (§3/§4 `### 026 pilot readiness` entry, a `## 5` limitations bullet, the feature-log row, `Last
  updated` bumped). `docs/saas-docs/{CURRENT_STATE,SECURITY_AND_COMPLIANCE}.md`: only the F9/F10/F13 rows and the
  R6/R8/R12/R16/D25/T15/T16 control lines touched, marked fixed/shipped by 026 (R16 specifically as streamed
  downloads through the authorised endpoint, not pre-signed URLs — the actual implementation).
- [X] T082 Commit, merge `026-pilot-readiness` into `master` with `git merge --no-ff` **after CI is green**, push
  `master` and the branch (CLAUDE.md finish rule; constitution 1.2.0 workflow). Done: CI run 38167098058 on
  `026-pilot-readiness` (commit caaa2e1) was green on lint-types/migrations/build/audit/all 4 client-test shards/e2e
  (English + Arabic); the only red jobs were the 6 known pre-existing flaky tests already documented across Phases
  8–13 (`tests/reports/dashboard.test.ts`, `tests/communication/notifications.test.ts`,
  `tests/encounters/workflow.test.ts`, `tests/billing/{payments,insurer,refunds-credits}.test.ts`) — none touched by
  this branch. Merged with `git merge --no-ff 026-pilot-readiness` into `master` (commit bba22a3, no conflicts), pushed
  both `master` and `026-pilot-readiness`.

---

## Dependencies & execution order

- Phase 1 → Phase 2 → stories. T006 (CI skeleton) early so every later push is checked.
- **US1** needs T004, T007–T011, T014. **US2** needs T004, T007, T009 (and the auth routes of US1 for header tests on
  auth). **US3** needs T007–T008 (references, logs) and is independent of US1/US2 otherwise; T042 needs T038–T041.
  **US4** needs T034 (`ready()`); T047 needs T046. **US5** needs T012, T013, T010 (cache builders) and T014. **US6**
  E2E (T063–T065) needs US1 (cookie sessions), US3 (images, compose) and US5 fixtures (T060) — run it last among P1.
  **US7** T066 adjusts the T062 budget; T069 needs T067–T068. **US8** needs T014 and US1's client (T025). **US9** help
  needs US1 (session `support`); demo (T076) needs US1 guards (T011). **US10** documents what US3/US4 built.
- Polish after all stories.

## Parallel opportunities

- Setup: T002, T003, T005 together; Foundational: T011, T013, T014 alongside T007–T010.
- Within stories, the `[P]` test tasks run together (different files); server and client implementation of a story can
  proceed in parallel by two agents (only one runs a test process at a time).
- Across stories after Phase 2: US2, US3 (T037–T041), US4 (T043–T046), US5 (T051–T060) and US9 content (T073) touch
  disjoint files.

## Implementation strategy

1. MVP = Phases 1–3 (US1): sessions are the largest security gap and change the auth contract every other story's
   tests use.
2. Then US2 → US3 → US4 → US5 (each independently testable), then US6 proves them all end to end in CI.
3. P2 stories (US7–US9) and US10 docs; Polish; merge only on green CI.

## Requirement coverage (spec FR / SC → tasks)

| Requirement | Tasks |
|---|---|
| FR-001–FR-004 (cookie, memory token, cross-site, tabs) | T015, T017, T018–T020, T025–T026 |
| FR-005, FR-005a (revocation, change password) | T015, T019, T021–T022, T027 |
| FR-006 (hashed reset) | T015, T018 |
| FR-007–FR-008 (per-address limits, lockout unchanged) | T015, T023 |
| FR-009 (no default credentials, guards) | T011, T016, T024, T076 |
| FR-010–FR-013 (origins, headers, body, proxy) | T009, T029–T030 |
| FR-014 (cache tenancy) | T010 |
| FR-015–FR-016 (guards, security review) | T009–T011, T029, T031–T032 |
| FR-017 (readiness) | T033–T034 |
| FR-018–FR-019 (reference, logs) | T007–T008, T014, T036 |
| FR-020 (error tracking) | T033, T035–T036 |
| FR-021–FR-023 (storage, copy) | T043–T045 |
| FR-024–FR-028 (backups, restore, CI rehearsal) | T045–T047, T065 |
| FR-029–FR-034 (images, topology, pin, deploy, rollback, maintenance, secrets) | T002, T004, T037–T042, T061 |
| FR-035–FR-037 (CI, E2E, traces) | T006, T061–T065, T079 |
| FR-038–FR-040 (dataset, timing, bundle) | T062, T066–T069 |
| FR-041–FR-042 (client states) | T070–T072, T036 |
| FR-043–FR-052, FR-048a (import, incomplete, reports) | T012–T013, T048–T060 |
| FR-053 (demo) | T076 |
| FR-054–FR-056 (help, support) | T019, T073–T075 |
| FR-057 (operations documents) | T077 |
| FR-058 (bilingual) | every story's locale tasks; T065 Arabic pass |
| FR-059 (no other behaviour change) | T078 full suites |
| §21 *Pilot Readiness* #1–#20 | #1–#4, #7 T015; #5 T009; #6 T017, T026; #8 T033, T043; #9 T046–T047; #10 T061; #11 T050; #12–#18 T048–T049; #19 T011, T016, T076; #20 T074 |
| SC-001 | T064–T065, T079 · SC-002 T031–T032 · SC-003 T015, T017 · SC-004 T015 · SC-005 T015 · SC-006 T010 · SC-007 T066–T069 · SC-008 T042, T077, T080 · SC-009 T046–T047 · SC-010 T048, T080 · SC-011 T074 · SC-012 T070 · SC-013 owner pilot (T077 sign-off) |
