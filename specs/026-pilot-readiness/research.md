# Research — 026 Pilot Readiness

Decisions R1–R32 resolve every technical choice the plan needs. Each records what was chosen, why, and what was
rejected. Code facts were verified on `master` `aa23958` + this branch (2026-10-09) by four read-only surveys; file
references are to that state.

## Verified starting point

| Area | Today | Where |
|---|---|---|
| CORS / headers | `cors()` allows every origin; no security headers; no `trust proxy`; JSON body default 100 kB; 413 answers the generic `errors.validation_error` | `app.ts:59-64`, `error.middleware.ts` |
| Client address | first `X-Forwarded-For` entry or `req.ip`, copied inline in ~11 places (spoofable) | `audit.middleware.ts:70-72`, `auth/appointment/billing-settings/campaign/communication/consent/dental/dev/encounter/holiday…controller.ts` |
| Health | `/health` returns `{status, timestamp}`, checks nothing | `app.ts` |
| Logging | Winston, one Console transport, JSON in production; no access log; errors only in `errorHandler` and worker `failed` handlers; no redaction | `config/logger.ts` |
| Error envelope | `{status:'error', message, error?}`; no reference | `utils/response.ts` |
| Refresh tokens | raw token as Redis key `refresh:<token>` → session JSON, set `refresh:user:<id>`; rotation by `GETDEL`; a replay gets 401 only (**no reuse detection, no grace**) | `auth.repository.ts:30-62`, `auth.service.ts:118-125` |
| Reset tokens | raw `reset:<token>` → user id, single use by `GETDEL` | `auth.repository.ts:87-90` |
| Revocation | reset revokes all; admin password set, deactivation, delete (soft `inactive`) revoke **nothing**; `authenticate` checks only the JWT, user status only inside `requirePermission` | `user.service.ts:112-131`, `auth.middleware.ts:24-37`, `permission.repository.ts:24-41` |
| Client session | `localStorage` keys `token`, `refresh_token`, `user`; refresh single-flight per tab; `auth:session-expired` event | `client/src/api/client.ts:53-149`, `context/AuthContext.tsx` |
| Seed | no `NODE_ENV` guard; `admin@clinic.com` / `password123` default | `server/scripts/seed.ts:20-27` |
| Cache keys | `appt:<branch>:…`, `slots:<branch>:…`, `patient:<id>:profile:<org|'any'>`, `patients:<branch>:search:…`, `rpt:dash:<branch>:…` (branch/entity first); only report cache and comm mark start with the org | `appointment.constants.ts:62-63`, `patient.service.ts:69-77`, `shared/cache.ts`, `report.service.ts:180` |
| Storage | `FileStorage {put, open, remove}`; local only (`STORAGE_DRIVER` ≠ `local` throws); documents `<org>/<patient>/<year>/<id><ext>`, images `images/<org>/<kind>/<owner>-<uuid><ext>`; downloads streamed by `fileResponse` | `shared/storage.ts`, `document.service.ts:132-212`, `images.ts:27-75` |
| Shutdown | workers, Prisma, Redis closed; HTTP server never closed | `server.ts` |
| Patients | create requires DOB + gender (`patient.validator.ts:57-65`); duplicates = canonical/raw phone + first + last name (`patient.repository.ts:137-150`); numbering `nextSequence` (own commit) / `nextSequenceTx`; delete = `inactive`; no CSV parser, no xlsx reader on the server; client has `write-excel-file` | |
| Reports | registrations by `registration_date` (`report.repository.ts:506-517, 553-560`); new vs returning by first completed encounter (`:479-492`, `report.patients.ts:20-28`) | |
| Build | no Dockerfile, no `.github/`, no E2E tool, no `engines`/`.nvmrc` (local Node 24.12); server scripts need `tsx` (devDependency); client initial JS ≈ **343 kB gzip** (entry 247 kB) with most pages imported eagerly in `App.tsx:6-28`; fonts already tracked (R9 done) | |
| Tests | server full run ≈ 12–15 min with `--maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit`; client 4 shards; architecture tests exist for envelope, layering, migrations, naming, auth matrix, axios, kit, tokens, locales | |

## Sessions and sign-in

### R1 — Refresh token in a cookie
**Decision**: cookie `clinic_rt`, `HttpOnly; SameSite=Strict; Path=/api/v1/auth; Max-Age=<refresh TTL>`, `Secure` from
`COOKIE_SECURE` (true in production — the API refuses to start otherwise; false in development and tests over
`http://localhost`). Set by login, refresh (when rotated), reset-password (active account), change-password and dev
quick login; cleared by logout and by a refused refresh. The body field `refresh_token` disappears from every response
and from the validators. A tiny `shared/cookies.ts` reads one cookie from the `Cookie` header (no `cookie-parser`).
**Why**: D2/D25; `SameSite=Strict` + same-site deployment (O1) means the browser never sends it cross-site.
**Rejected**: `__Host-` prefix (needs `Path=/`, widening exposure to every API call); keeping a body token for future
native apps (no native client exists; a token-in-body flow can be added for it later behind its own route).

### R2 — Cross-site protection on refresh and logout
**Decision**: both require `Origin` (or `Referer` when `Origin` is absent) whose origin is in the allowed list, **and**
the header `X-Requested-With: clinic-web` (a non-simple header: a cross-site page cannot send it without a CORS
preflight the allowlist refuses). Otherwise 403 `errors.cross_site_request`, nothing changes.
**Why**: OWASP defence in depth on top of `SameSite=Strict`; no token state to keep.
**Rejected**: double-submit token cookie (needs a readable cookie and client plumbing for no extra protection here).

### R3 — Hashed tokens, grace and reuse detection
**Decision**: Redis keys use `sha256(token)` (hex): `refresh:<h>` → session JSON (+ `family` id), `refresh:user:<id>`
set of hashes, `reset:<h>` → user id. On refresh: `GETDEL refresh:<h>` → found ⇒ rotate: store new token, set
`refresh:grace:<h>` (20 s, → `{user_id, family}`) and `refresh:used:<h>` (TTL = remaining refresh lifetime). Not
found ⇒ grace key present ⇒ issue a new **access token only** (no Set-Cookie; the browser already holds the new cookie
from the winning tab) ⇒ else used key present ⇒ revoke all of the user's sessions, 401 `errors.session_reused` ⇒ else
401 `errors.invalid_refresh_token`. Migration: existing raw keys are simply not found → everyone signs in once (no live
users; spec assumption).
**Why**: FR-004/FR-006; grace without storing a raw token anywhere.
**Rejected**: a longer grace that re-issues the same refresh token (needs the raw token stored); no reuse detection
(spec asks for it).

### R4 — Cross-tab refresh in the client
**Decision**: the access token lives in a module variable in `api/client.ts`. Refresh runs inside
`navigator.locks.request('clinic-auth-refresh', …)`; inside the lock a tab first checks whether another tab just
published a token on `BroadcastChannel('clinic-auth')` (message `{type:'token', token, expires_at}`) and uses it,
otherwise calls `/auth/refresh` and broadcasts the result. Sign-out broadcasts `{type:'signed-out'}`. Fallback when
Web Locks are missing: today's per-tab single-flight (the server grace covers the race). Proactive refresh 60 s before
expiry while the tab is visible; the expiry moment is computed from `expires_in` at receipt with `performance.now()`
(monotonic) — never from the JWT `exp` against the browser clock, so clock skew cannot sign anyone out early.
**Why**: D3; server grace remains the safety net.

### R5 — Session bootstrap on load
**Decision**: `AuthContext` starts in `restoring`: it erases the legacy `localStorage` keys `token`, `refresh_token`,
`user` (R1 migration) and calls `POST /auth/refresh`; success → `signed-in` with the payload (user, permissions,
preferences, `support`), failure → `signed-out`. Protected routes render a skeleton while restoring. The user object is
no longer persisted to page storage (`preferences/store.ts` stops writing `USER_KEY`). The refresh response becomes the
full login payload (`token`, `expires_in`, `user`, `support`).
**Cookies blocked**: when `navigator.cookieEnabled` is false after sign-in, a bilingual notice says the session will not
survive a reload (edge case).

### R6 — Revocation and immediate access-token refusal
**Decision**: `authService.revokeUser(userId, { keepCurrent? })` = delete every refresh hash of the user + set
`auth:revoked-before:<userId>` = now (ms) with TTL = access-token lifetime. `authenticate` reads that key (one Redis
`GET`, pipelined with nothing else) and refuses a JWT whose `iat_ms` claim (new claim; `iat` is in seconds) is earlier,
with 401 `errors.session_revoked`. Called from `user.service.updateUser` (password set, status leaving `active`),
`deleteUser`, reset-password, change-password (then a fresh pair for the caller). Redis unavailable ⇒ `authenticate`
fails closed with 503 `errors.service_unavailable` — consistent with sessions requiring Redis (005).
**Why**: FR-005 "next request refused" on every route, including the few without `requirePermission`.
**Rejected**: a DB read of user status per request (adds a query to every call); waiting up to 15 minutes.

### R7 — Change own password
**Decision**: `POST /auth/change-password` (JWT) `{ current_password, new_password }`; validator: rule 7 complexity,
different from current. Wrong current password → 400 field error and counts towards the lockout (`login:fail`).
Success: hash, `revokeUser`, new pair (cookie) + login payload; audit `update` on the user recorded by the service
(`password_changed: true`, no values); route `selfAudited`. Client: *Change password* in the user menu → kit `Modal`.

### R8 — Rate limiting
**Decision**: extend `shared/rate-limit.ts` with `hitWindow(key, limit, windowSeconds) → {allowed, remaining,
resetSeconds}` (MULTI `INCR` + `EXPIRE NX` + `TTL`) and a middleware factory `rateLimit({ bucket, limit, window,
key: req => string, failOpen, countOnly? })` in `middleware/rate-limit.middleware.ts`. Buckets: `signin` (ip, 20/900 s,
closed — **failures only**: the middleware refuses when the address's failure counter has reached the limit
(`peekWindow`, a GET + TTL), and `auth.service` increments it only on a failed sign-in, so a clinic's staff behind one
address can all sign in), `forgot` (ip 5/3600 s and e-mail 3/3600 s, closed), `reset` (ip 10/3600 s, closed),
`refresh` (ip 60/60 s, closed), `import-preview` (user 10/3600 s on `POST /patient-imports`, closed — an expensive
write), `client-errors` (user 20/60 s, open), `api` (ip 1 200/60 s, open; mounted after the webhook router, before
every `/api/v1` router). Keys
`rl:<bucket>:<ip|email-hash>:<window-start>`. Refusal: 429 via `errorResponse` with `errors.too_many_attempts`
(interpolated minutes), `Retry-After` header, `error.retry_after_seconds`. Values from env (App. B); `.env.test` sets
them very high except where a test lowers them through a test-only setter.
**Rejected**: `express-rate-limit` + `rate-limit-redis` (two dependencies for ~60 lines we already half have).

### R9 — Trusted proxy and client address
**Decision**: `app.set('trust proxy', env.TRUST_PROXY)` (integer hops; 0 in development/test). One helper
`shared/request-meta.ts` `clientIp(req)` = `req.ip` and `userAgent(req)`; every inline `x-forwarded-for` reader is
replaced; an architecture test fails on any other `x-forwarded-for` read in `server/src`.

### R10 — Production bootstrap and seed guards
**Decision**: `server/src/cli/bootstrap.ts` (compiled into the image as `dist/cli/bootstrap.js`):
`--org-name`, `--org-name-ar`, `--country`, `--timezone`, `--currency`, `--branch-name`, `--owner-email`; password from
`OWNER_PASSWORD_FILE` (a file path, so it never appears in shell history) or a hidden TTY prompt. Creates the
organisation, main branch, provisioning (roles + permissions + catalogue + communication defaults through the existing
provisioning services) and the Owner; refuses when the organisation (by name) already has an active Owner; password
rule 7 + not in `shared/weak-passwords.ts` (≈ 200 common passwords incl. Arabic-keyboard and clinic words) + does not
contain the e-mail's local part; audit `create` on the user (actor = new Owner, description `bootstrap`).
`shared/deployment.ts` `assertNotProduction(commandName)` (refuses when `APP_ENV=production`; `APP_ENV` defaults to
`production` when `NODE_ENV=production`, else `development`) is called first by `scripts/seed.ts`,
`scripts/seed-report-demo.ts`, `scripts/perf-data.ts` and `src/cli/demo-clinic.ts`; an architecture test checks every
`scripts/seed*.ts`, `scripts/perf-*.ts` and `src/cli/demo*` calls it.

## Web security baseline and observability

### R11 — Security headers
**Decision**: `helmet` (runtime dependency, zero transitive deps) for the API with CSP `default-src 'none';
frame-ancestors 'none'`, HSTS 1 year (production), `noSniff`, `referrerPolicy: no-referrer`, `crossOriginResourcePolicy:
same-origin`, permissions policy via a one-line header; `fileResponse` keeps its `sandbox` CSP for downloads. The web
application's CSP is set by Caddy for static files: `default-src 'self'; script-src 'self'; style-src 'self'
'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; frame-src
'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` (`'unsafe-inline'`
styles only — React style attributes; no inline scripts: Vite `build.modulePreload.polyfill = false`). The E2E journey
fails on any CSP violation in the console.
**Rejected**: hand-written header middleware (helmet is the maintained default and small).

### R12 — CORS and body limits
**Decision**: `cors({ origin: allowlist, credentials: true })` where allowlist = `CLIENT_URL` origin + `CORS_ORIGINS`;
production refuses to start with an empty list. `express.json({ limit: MAX_JSON_BODY })` and `urlencoded` likewise;
`/api/v1/patient-imports` gets its own `express.json({ limit: '8mb' })` mounted before the global parser. 413 →
`errors.payload_too_large`. Architecture test: `cors(` must be called with an `origin` option.

### R13 — Request reference and context
**Decision**: first middleware `requestContext` generates an 8-character id (Crockford base32 from
`crypto.randomBytes(5)`), stores `{ requestId, organizationId?, userId? }` in `AsyncLocalStorage`
(`shared/request-context.ts`; `authenticate` fills organisation/user), sets `X-Request-Id`. `errorResponse` adds
`reference` to every error envelope. Client `ApiError.reference`; display `XXXX-XXXX`. BullMQ jobs open their own
context (`jobId`, organisation) so job logs carry it.
**Rejected**: accepting the proxy's id (long UUIDs are hard to read over the phone; Caddy is configured not to set one).

### R14 — Logs and redaction
**Decision**: Winston production format JSON with `timestamp`, `level`, `message`, `reference`, `organization_id`,
`user_id` (from the context) and a `redact` format that deep-walks metadata and replaces values whose key matches
`/pass|token|secret|authorization|cookie|phone|whatsapp|national_id|email|notes|complaint|diagnos|medical|allerg|
medication|chronic|body/i` with `[redacted]`, truncates strings > 500 chars, and strips query strings from any `url` or
`path`. Access log middleware writes on `res.finish`: method, path (`originalUrl` without query), status, duration ms,
size. Errors log message + stack (stack never in responses). `tests/observability/redaction.test.ts` sends a request
carrying each sensitive field (body, query, headers, cookie) through a failing route and asserts none appears in the
captured log output.

### R15 — Error tracking and client error reports
**Decision**: optional `@sentry/node` (runtime dependency, loaded with `await import()` only when
`ERROR_TRACKING_DSN` is set; works with self-hosted Sentry / GlitchTip): `beforeSend` strips request data, user
fields other than ids, breadcrumbs, and runs the R14 redactor over extra data; tag `reference`. Client: no SDK — the
error boundary and the API client's unexpected-error path `POST /api/v1/client-errors` `{ message, stack, route,
reference?, user_agent }` (JWT; 20/min per user via R8; validator caps sizes), which logs at `error` and forwards to the
tracker when configured. Not audited (O5).
**Rejected**: `@sentry/react` in the client bundle (≈ 70 kB gzip against a 343 kB entry; errors still need a reference
the server knows); no tracking at all (FR-020).

### R16 — Health and readiness
**Decision**: `/health` unchanged. `/health/ready` runs in parallel with a 2 s timeout each: `prisma.$queryRaw\`SELECT
1\`` (in a repository-free helper in `config/db.ts` — config is allowed Prisma), `redis.ping()`, `storage().ready()`
(new `FileStorage.ready()`: local = `fs.access(UPLOAD_DIR, W_OK)`; s3 = `HeadBucket`). 200 `{status:'ready'}` or 503
`{status:'not_ready', failing:[…]}` through `successResponse` / `errorResponse` (envelope kept; the `data`/`error` field
carries it). Graceful shutdown: `server.close()` first (stop accepting, drain ≤ 10 s), then the existing closes.

### R17 — Cache keys with the organisation
**Decision**: `shared/cache.ts` exports `cacheKey(orgId, ...parts)` → `org:<org>:<parts…>`; `remember(key, …)`,
`invalidatePrefix(prefix)` stay but key builders move into cache.ts: `availabilityPrefixes(org, branch)`,
`patientProfileKey(org, id)`, `patientSearchPrefix(org, branch)`, `dashboardPrefix(org, branch)`,
`reportKey(org, …)`, `notificationCountKey(org, user)`; `organization_id` becomes required (no `'any'`). Callers:
appointment, holiday, working-hours, patient, invoice(+credit), payment, insurer-payment, report, notification.
Architecture test: every `remember(` / `invalidatePrefix(` argument comes from a `shared/cache.ts` builder (grep for
template literals at call sites). `tests/isolation/cache-tenancy.test.ts`: two organisations; warm each cached read for
A; read as B (same branch-shaped ids impossible, so B asks its own questions and A's ids) → never A's data; every write
clears its keys.
**Existing keys after deploy**: old-format keys expire by TTL (≤ 10 min); nothing to migrate.

## Storage, backups, deployment

### R18 — S3-compatible storage driver
**Decision**: `@aws-sdk/client-s3` (runtime dependency). `S3FileStorage implements FileStorage`: `put` (PutObject,
`ContentType`, `ServerSideEncryption` from `S3_SERVER_SIDE_ENCRYPTION` when set, metadata `sha256`), `open`
(GetObject → `{ stream: Body as Readable, size: ContentLength }`, `null` on `NoSuchKey`), `remove` (DeleteObject),
`ready` (HeadBucket). `storage()` picks the driver from `STORAGE_DRIVER`; env validates `S3_*` when `s3`. Keys
unchanged. Tests run against a MinIO service in CI (`S3_TEST_ENDPOINT`; skipped locally when unset) plus unit tests with
an in-memory fake of the client.
**Rejected**: pre-signed URLs (R16 of `docs/saas-docs`) — streaming through the API keeps the permission check and the
read audit on every download (D9); MinIO SDK (S3-only API covers every provider).

### R19 — Copying existing files
**Decision**: `src/cli/storage-copy.ts [--dry-run]` walks `UPLOAD_DIR` (documents and `images/`), key = relative
path with `/`; for each file: compute sha256; HEAD the object — same size and `sha256` metadata ⇒ skip; else upload
then re-HEAD and compare ⇒ `copied` / `failed`. Prints totals; exit code 1 when any failed; never deletes.

### R20 — Backups
**Decision**: a `backup` image (`deploy/backup/Dockerfile`: `postgres:15-alpine` + `age` + `rclone` + `busybox crond`)
running `backup.sh` hourly: `pg_dump -Fc` (one snapshot) → `age -r $BACKUP_AGE_RECIPIENT` → `rclone copyto` to
`$BACKUP_REMOTE/hourly/<UTC timestamp>.dump.age`; at 02:00 UTC also to `daily/`. A manifest (row count per table +
`_prisma_migrations` names) is produced by `psql` in the same run, encrypted and stored beside the dump. Retention:
`rclone delete --min-age 48h hourly/` and `--min-age 35d daily/`, run only after the new upload succeeded. Local-disk
documents: `rclone copy $UPLOAD_DIR $BACKUP_REMOTE/files/` (copy never deletes). Success → `curl $BACKUP_HEARTBEAT_URL`;
failure → JSON log line `event=backup_failed` and no heartbeat. `restore.sh <dump>`: fetch, `age -d -i <key file>`,
`pg_restore --clean --if-exists --no-owner` into an empty database, then `node dist/cli/verify-restore.js <manifest>`
(counts and migrations compared, missing files listed for the configured storage), prints the elapsed time.
**Rejected**: WAL archiving on the single server (pgBackRest/WAL-G — far more moving parts; a managed database gives
PITR when ≤ 15 min matters); gpg (heavier key handling than `age`).

### R21 — Images and pilot topology
**Decision**:
- `server/Dockerfile`: `node:24-alpine` build stage (`npm ci`, `prisma generate`, `tsc`, copy locales) → runtime stage
  (`npm ci --omit=dev`, `dist/`, `prisma/`, `USER node`, `CMD node dist/server.js`). Production CLIs are under
  `src/cli/` so they compile into `dist/cli/` (bootstrap, demo-clinic, storage-copy, verify-restore,
  communication-tick, campaign-tick — the two tick scripts move from `scripts/` into `src/cli/`, keeping thin
  `scripts/` wrappers for `tsx` use).
- `client/Dockerfile`: build stage (`npm ci`, `vite build` with `VITE_API_URL=/api/v1`) → `caddy:2-alpine` with
  `dist/` in `/srv`, `deploy/Caddyfile`, and `deploy/maintenance/index.html` (bilingual, self-contained).
- `deploy/compose.yaml`: `web` (Caddy: TLS for `$SITE_ADDRESS`, `/api/*` → `api:5000`, SPA fallback, CSP/HSTS
  headers, `handle_errors 502 503 504` → maintenance page for navigations / JSON 503 for `/api/*`), `migrate`
  (one-shot `npx prisma migrate deploy`), `api` (`depends_on: migrate: service_completed_successfully`, healthcheck
  `/health/ready`), `postgres` and `redis` (profile `local-services`, Redis `appendonly yes` + `requirepass`), `backup`,
  optional `minio` (profile `local-s3`, staging/E2E only). Volumes for Postgres, Redis, Caddy data, uploads.
  `deploy/env.production.example` documents every variable.
- `deploy/scripts/deploy.sh <tag>` (records the running tag in `.release-previous`, pulls, `up -d`), `rollback.sh`
  (starts the recorded previous tag). Images: `ghcr.io/<owner>/clinic-api:<sha>` / `clinic-web:<sha>`, pushed by CI on
  `master`; the operator may also `docker compose build` on the server.
**Rejected**: nginx (Caddy gives automatic TLS and simpler config); one image for API + static files (the proxy serves
static files and the maintenance page even when the API is down); Kubernetes (pilot is one server).

### R22 — Migration safety for rollback
**Decision**: `server/scripts/check-migration-safety.mjs` lists migration folders added relative to `origin/master`
(CI: the merge base) and fails when their SQL contains `DROP TABLE`, `DROP COLUMN`, `RENAME COLUMN`, `RENAME TO`,
`ALTER COLUMN … TYPE` or `SET NOT NULL` without a line `-- rollback-safe: <reason>`. The plan template note and
`docs/operations/release-rollback.md` explain expand/contract.

## Continuous integration and end-to-end

### R23 — Pipeline
**Decision**: `.github/workflows/ci.yml` on push and pull_request, Node from `.nvmrc` (24), npm cache, concurrency per
ref. Jobs:
1. `lint-types` — both `oxlint`; server `tsc --noEmit -p tsconfig.json` and `-p tsconfig.test.json`; client `tsc -b`.
2. `server-test` — services `postgres:15-alpine`, `redis:7-alpine`, `minio`; matrix shard 1/3–3/3 (each its own
   database `clinic_system_s<n>_test`, `REDIS_DB` n); `npx jest --shard=<n>/3 --maxWorkers=2 --workerIdleMemoryLimit=1200MB
   --forceExit`.
3. `client-test` — matrix shard 1/4–4/4 `npx vitest run --shard=<n>/4`.
4. `migrations` — `prisma migrate deploy` on an empty database; `prisma migrate diff --from-migrations prisma/migrations
   --to-schema-datamodel prisma/schema.prisma --shadow-database-url … --exit-code`; `check-migration-safety.mjs`.
5. `audit` — `npm audit --omit=dev --audit-level=high` in both workspaces (fails); full `npm audit` reported.
6. `build` — both builds; `client/scripts/check-bundle-size.mjs` (R27); `docker buildx build` both images (no push;
   pushed by a `publish` job on `master` with `packages: write`).
7. `e2e` — needs `build`; loads the images, `docker compose -f deploy/compose.yaml -f deploy/compose.e2e.yaml up`,
   bootstraps, runs Playwright; uploads report and traces on failure.
8. `backup-restore` (on `master` and nightly) — compose up with `local-services`, seed a small demo, run `backup.sh`
   into a local rclone remote with a throwaway age key, `restore.sh` into a fresh database, `verify-restore` must pass.
The server test setup accepts `DATABASE_URL`/`REDIS_DB` from the environment (still refusing names not ending in
`_test`). Branch protection on `master` requiring these checks is an owner setting documented in the runbook.

### R24 — End-to-end journey
**Decision**: Playwright (`@playwright/test`, devDependency) in a new `e2e/` folder with its own `package.json`
(Chromium only). `deploy/compose.e2e.yaml` overrides: `SITE_ADDRESS=:80` (HTTP on localhost — Chromium treats
localhost as secure, so `Secure` cookies work), `COOKIE_SECURE=true`, `*_PROVIDER=log`, `STORAGE_DRIVER=s3` with MinIO,
low rate limits off. `global-setup` runs `bootstrap` (organisation + Owner) via `docker compose exec`.
`critical-path.spec.ts` = §22 steps 1–23 as `test.step`s in English: (1) Owner creates rooms + working hours in the UI
(organisation and branch from bootstrap); (2) users Doctor + Receptionist; (3) services; (4) register; (5) book; (6)
confirmation visible as *sent* in the patient's message history (log channel); (7) run
`node dist/cli/communication-tick.js --at <appointment − 24 h>` in the api container, reminder visible; (8) check-in;
(9–16) visit: complaint, notes, finding, chart condition, plan, procedure linked to plan, upload an X-ray (fixture
PNG), complete; (17) book follow-up; (18) receptionist issues the invoice; (19) partial payment; (20) balance on the
hub; (21) *Send payment reminder*; (22) dashboard figures; (23) audit log shows the actions. `arabic.spec.ts`: switch
to Arabic; on sign-in, registration, booking, visit, invoice and dashboard assert `dir="rtl"` and no visible text
matching an untranslated key (`/\b[a-z_]+\.[a-z_.]+\b/`) and no i18next `missingKey` console output. Every spec fails
on console CSP violations or uncaught errors. `trace: 'retain-on-failure'`, HTML report artifact.
**Rejected**: Cypress (heavier, weaker multi-tab support); API-only journey (the spec asks for a browser).

## Performance

### R25 — Pilot-plus dataset
**Decision**: `server/scripts/perf-data.ts` (development only, `assertNotProduction`, refuses `*_test` databases and
organisations that already hold patients not created by it) merges the generators of `seed-report-demo.ts --volume`
and `tests/segmentation/performance.test.ts`: one organisation "Pilot Plus (026)", deterministic PRNG, `createMany` in
chunks of 2 000, volumes of D15 including 1 000 000 `audit_logs` rows written directly (the table's immutability
trigger allows inserts). `--dry-run` prints counts.

### R26 — Timing and budgets
**Decision**: `server/scripts/perf-timing.ts` signs in as the dataset's Owner and calls each busiest read 50 times
uncached (`CACHE_BYPASS=true` — a development-only switch read by `remember` that skips the read, R17), with realistic
parameters (random patient, a busy day), and prints p50/p95 per endpoint against the D14 budget (exit 1 when over).
Endpoints: `GET /patients/search?q=…`, `GET /appointments?date=…` (calendar day), `GET /appointments/today`,
`GET /patients/:id/summary`, `GET /invoices`, `GET /audit-logs`, `GET /reports/dashboard`. Run on staging-size hardware
by the operator (quickstart) and locally during implementation; not a CI gate (runner hardware varies). Fixes found
over budget (indexes in a `perf_indexes` migration, query shape, or caching with invalidation) are tasks of US7.

### R27 — Client download budget
**Decision**: lazy-load the eagerly imported heavy pages (`PatientHub`, `Encounter`, `TreatmentPlan`, `Appointments`,
admin pages) with the existing `lazy()` + `Suspense` pattern; enable `build.manifest`; `client/scripts/check-bundle-size.mjs`
computes the gzip size of the entry chunk plus its static imports from the manifest and fails above **330 kB**
(today ≈ 343 kB; the lazy split is expected to bring it well under; the budget is set to the measured size after the
split + 10% when that is lower). Fonts stay TTF (≈ 190 kB, cached after the first visit).

## Client states, help, demo

### R28 — Connection states
**Decision**: `client/src/api/connection.ts` — a tiny external store (`useSyncExternalStore`) with `online`
(window `online`/`offline` events) and `service: 'ok' | 'restarting'`. Interceptor: no response or 502/503/504 →
`service = 'restarting'`; GET/HEAD retried at 1, 2, 4, 8, 15 s (then fail with `errors.service_unavailable`); writes
are **not** retried (a timed-out POST may have succeeded) — rejected with `ApiError(503)`; any successful response →
`service = 'ok'`. 429 → `ApiError` with `retryAfterSeconds`, message `errors.too_many_attempts`. Other 5xx →
`errors.unexpected_with_reference` + reference + support contact, and a client error report (R15).
`layout/ConnectionBanner.tsx` (kit `Alert`) in `AppShell` above the page. Dialogs already keep their values on error
(they stay open); a test per state proves it for the patient form and the booking dialog.

### R29 — Help guide
**Decision**: the guide is an i18next **namespace** `help` — `client/public/locales/en/help.json` and
`ar/help.json` — so every guide string goes through `t()` (constitution III) yet is loaded only when *Help* opens
(`i18n.loadNamespaces('help')` in the page; `useTranslation('help')`; not in the initial download). Shape:
`{ "topics": { "<id>": { "title", "summary", "steps": [string], "related": [ids] } }, "ui": {…} }` read with
`t('topics', { returnObjects: true })`; the non-text metadata (`roles: [...slugs]`, `screens: [route patterns]`) lives in
code, `components/help/helpTopics.ts`, keyed by the same ids. Under Vitest the namespace is added to the test i18n
resources (the HTTP backend is skipped there). Page `pages/Help.tsx` (lazy route `/help`, `/help/:topicId`,
any signed-in user): role filter (the user's roles first), search box, topic list, topic page with numbered steps,
*How to report a problem* topic, support contact from the session. Header button (kit `Button` icon `CircleHelp`,
before `UserMenu`) links to `/help?from=<pathname>`; the topic whose `screens` match `from` opens first. Tests: en/ar
parity of `help.json` (same keys, same step counts — the existing locale parity test extended to every namespace),
every id in `helpTopics.ts` has text in both languages and vice versa, every §22 step of each system role covered (a
coverage table in the test), every `screens` pattern matches a route in `App.tsx`.
**Rejected**: a separate `public/help/*.json` rendered without `t()` (breaks constitution III); Markdown files + a
renderer dependency; guide text in `translation.json` (would ship in the initial download).

### R30 — Demo clinic
**Decision**: `server/src/cli/demo-clinic.ts [--reset]` (compiled; runs on staging from the image) — refuses
`APP_ENV=production`; password for the demo staff from `DEMO_PASSWORD` (validated by rule 7). Builds through the
**services** (registration, booking, transitions, encounters with findings, chart conditions and procedures, perio
exam, plans, invoices, payments, credit note, messages via the log channel, a segment and a campaign) with a
deterministic PRNG and fictional bilingual name lists; staff `owner|admin|doctor1|doctor2|assistant|reception|
accountant@demo.clinic.test`; phones `+9665000xxxxx` (reserved test range). Idempotent by the demo organisation's
fixed slug: present ⇒ "already exists, use --reset"; `--reset` deletes only that organisation's rows (in FK order,
inside a transaction) and rebuilds. ≈ 300 patients, −90 to +30 days.
**Rejected**: raw `createMany` (would bypass numbering, balances and audit trails the training needs to show).

## Patient import

### R31 — File reading in the browser, checking on the server
**Decision**: the client reads the file: `.xlsx` with `read-excel-file` (new client dependency, lazy chunk; same
author as `write-excel-file`), `.csv` with a small RFC 4180 parser `client/src/utils/csv-parse.ts` after
`new TextDecoder('utf-8', { fatal: true })` (BOM stripped; a decode error ⇒ "Save the file as UTF-8 CSV or Excel").
The client sends `{ branch_id, file_name, header: string[], rows: string[][] }` (≤ 10 000 rows; 8 MB body limit) to
`POST /patient-imports`. The server owns everything else: heading recognition (EN/AR aliases in
`patient-import.constants.ts`), normalisation (trim, Arabic-Indic digits, `;` lists, dates `YYYY-MM-DD` /
`DD/MM/YYYY`), validation with the patient validator's rules (shared functions extracted to
`modules/patient/patient.rules.ts`), canonical phones, duplicate matching (set-based queries: `phone_normalized = ANY`,
`national_id = ANY`, `(lower(first), lower(last), dob) IN …`, plus in-file matching), and storage of the checked rows as
JSON on `patient_imports.rows` (cleared on apply/discard). The template is generated in the browser (`write-excel-file`
/ `toCsv`) from the column list the server returns with `GET /patient-imports` (`columns`: key, English and Arabic
heading, required, example) — one source of truth, no extra route.
**Why**: no binary parsing on the server (zip-bomb / parser CVE surface), no file kept (FR-050), one server truth.
**Rejected**: server-side `xlsx` (SheetJS npm build is outdated with advisories) or `exceljs` (large); storing the file.

### R32 — Apply, numbering, undo
**Decision**: apply = BullMQ job `patient-import:apply` (queue `patient-imports`, jobId = import id, 3 attempts);
status `applying` with progress (`created_count` updated per chunk). Chunks of 250 rows, each in one transaction:
`nextSequenceTx` per patient (numbers consecutive per chunk and never shared), insert patient with `import_id`,
`previous_file_number`, `registration_date` (file value or now), mark the row `created` (id stored in the rows JSON),
re-check duplicates for that chunk against patients created since the preview (newly matching rows are skipped as
`duplicate_since_preview`). Audit: `auditService.record` per patient (`create`, description `import`) batched per chunk,
one `update` on the import at completion; route `selfAudited`. Then `rows` = null, status `applied`,
`invalidatePatient`/dashboard for the branch. Resume: a retried job skips rows already `created`. Final failure →
status `failed` (undo available for what was created). Expiry: a scheduler `patient-import:cleanup` (hourly) discards
previews past `expires_at`. Undo: one transaction; candidates = patients with `import_id` = id; untouched = no row in
any child table listed in §7 rule 18 and `updated_at` ≤ `created_at` + 2 s; untouched ones are hard-deleted (audit
`delete` with the full before-snapshot, recorded before deletion); the kept ones are returned with reasons.
**Why the hard delete**: a soft delete (`inactive`) would leave the mistaken rows matching every re-import as
duplicates and cluttering searches; nothing clinical exists for them and the audit log keeps the full record —
recorded in Complexity Tracking against constitution VIII.
**Progress display**: the import page shows apply progress with a new kit primitive `components/ui/ProgressBar.tsx`
(`role="progressbar"`, `aria-valuenow/min/max`, token colours, logical direction) — constitution IV: added to the kit,
index and gallery first, then used by the page.
