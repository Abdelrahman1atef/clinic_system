# C3 — Application security and software supply chain

Commit audited: `75bdd10` (branch `042-production-readiness-audit`), 2026-10-25. Read-only static review: no build, test,
`npm audit`, Docker or network was run. Every claim below was traced in code at this commit. Paths are relative to the
repository root `D:\Programing\Projects\clinic_system`. Secret values are never shown; masked fragments only.

Classes: CONFIRMED BUG (code path traced) · DEFENSE-IN-DEPTH · MISSING VERIFICATION · DOC MISMATCH · COMPLIANCE QUESTION ·
ENHANCEMENT. Severity: P0 blocker · P1 high · P2 medium · P3 low.

Summary: I found **no reachable injection, XSS, open redirect, mass-assignment or HTTP SSRF exploit** in the code
reviewed. One **P1 operational defect** sits inside this scope (supply chain and deploy): the backup image cannot be
built since feature 027, and `deploy.sh` hides the failure. There are two P2 items (invitation and export tokens written
to the proxy access log; an untracked, un-ignored `clinic_system.rar` at the repository root) and a P2 gap in
verification (CI has been switched off since 2026-10-18, so no automated dependency, image or end-to-end gate runs).
The other findings are P3 defense-in-depth items.

---

## (a) OWASP mapping

### OWASP Top 10 (2021)

| Category | Controls found (file:line) | Gaps | Status |
|---|---|---|---|
| A01 Broken access control | Bearer-only clinic API (`server/src/middleware/auth.middleware.ts:54`); cookie routes need the same-site check (`server/src/middleware/security.middleware.ts:53-59`, `server/src/modules/auth/auth.routes.ts:41-58`); case-sensitive routing (`server/src/app.ts:90`); document reads/downloads take the viewer (`server/src/modules/document/document.service.ts:205-221`); export link is single-use (`server/src/modules/tenant-export/tenant-export.service.ts:132-148`, `GETDEL`) | Client-side path traversal in route parameters (C3-05). Object-level authZ belongs to C1, not this report | PASS (scope) / NOT VERIFIED (BOLA depth) |
| A02 Cryptographic failures | HMAC + `timingSafeEqual` for webhooks (`server/src/modules/webhook/webhook.validator.ts:26`, `webhook.service.ts:53`), PoW (`server/src/shared/pow.ts:29-31,57`), TLS-ask token (`server/src/internal.router.ts:17-23`); JWT HS256 pinned (`auth.middleware.ts:54`); host-only HttpOnly/SameSite=Strict/Secure cookie (`server/src/shared/cookies.ts:39-49`); production secret refusals (`server/src/config/env.ts:366-411`) | Tokens in proxy logs (C3-02) | PASS with C3-02 |
| A03 Injection | No `$queryRawUnsafe`/`Prisma.raw` in request paths (only the operator CLI `server/src/cli/db-roles.ts:54`, quote-escaped `:17`); every `Prisma.sql` binds values (`server/src/modules/segment/segment.repository.ts:29-140`, `report.repository.ts:40-61`); architecture rule 4 (`server/tests/architecture/security.test.ts:67-85`); text-only mail (`server/src/shared/channels/smtp-email.ts:31`, no `html:` caller anywhere); CSV formula guard on every server export (`server/src/shared/csv.ts:21-29`; callers listed in (e)); `child_process` only for `git rev-parse` at boot (`server/src/config/env.ts:100`) | `;`-separator CSV bypass (C3-11); landing JSON-LD `set:html` (C3-12) | PASS |
| A04 Insecure design | PoW + address/contact limits on public writes (`server/src/middleware/public.middleware.ts:12-36`); per-user/per-patient message limits (`server/src/modules/message/message.service.ts:297-300`); upload caps (`server/src/modules/document/document.upload.ts:8-11`) | Unthrottled pre-limiter DB lookups (C3-03); unthrottled public reads and `/health/ready` (C3-04); 8 MB parser before auth (C3-10) | PASS with P3 gaps |
| A05 Misconfiguration | helmet CSP `default-src 'none'`, frameguard, no-referrer, CORP (`security.middleware.ts:91-109`); Caddy CSP/HSTS/nosniff per host (`deploy/Caddyfile:75-81,169-174,221-227`); platform API 404 on clinic hosts (`deploy/Caddyfile:95-112`); `/internal` 404 publicly (`deploy/Caddyfile:67-70`) | `NODE_ENV` not tied to `APP_ENV=production` (C3-09); SPA hosts lack Permissions-Policy/COOP; Meta script allowed on every clinic page (C3-13); dev compose open ports (C3-18) | PASS with P3 gaps |
| A06 Vulnerable/outdated components | Lockfiles v3, every package registry-resolved with integrity (`package-lock.json`, `server/package-lock.json`, `e2e/package-lock.json`); `npm audit --omit=dev --audit-level=high` in CI (`.github/workflows/ci.yml:194-215`) | CI disabled (C3-16); `@sentry/node` 8.55.2 and `prisma` 5.22.0 are old majors (re-measure with `npm audit`, which the main agent runs) | NOT VERIFIED (audit run is the main agent's) |
| A07 Identification and authentication | Rate limits for sign-in/forgot/reset/refresh/hand-over/choose (`auth.routes.ts:18-58`); JSON-only sign-in (`security.middleware.ts:66-67`) | Out of scope beyond what is listed | NOT VERIFIED (C2 scope) |
| A08 Software and data integrity | Integrity hashes in every lockfile; publish job tags images by SHA (`ci.yml:409-425`); raw-body HMAC webhooks | Actions pinned by tag, not SHA; no top-level `permissions:`; no SBOM or image scan; CI off (C3-16); base images not digest-pinned (C3-17) | FAIL (supply-chain gate absent) |
| A09 Logging and monitoring | Redaction by key and value (`server/src/shared/redact.ts:16-80`); Caddy drops headers and the query (`deploy/Caddyfile:38-58`); API access log logs the route pattern (`server/src/middleware/access-log.middleware.ts:16-26`) | Path-carried tokens kept in the Caddy log (C3-02) | FAIL (C3-02) |
| A10 SSRF | `safeRequest`: https only, no credentials, every resolved address checked and pinned (`server/src/shared/http-guard.ts:76-89,117-177`), no redirects (`:152-155`), size cap (`:158-164`); save-time check (`:96-115`, used at `server/src/modules/channel/channel.service.ts:225-231`); Graph host fixed (`server/src/modules/channel/channel.graph.ts:10,30`) | Operator-set SMTP host not checked (C3-06); idle timeout only, a few old/odd IPv6 ranges (C3-07) | PASS with P3 gaps |

OWASP Top 10:2025 cross-reference (secondary): A03:2025 *Software Supply Chain Failures* → C3-01, C3-16, C3-17;
A09:2025 *Logging and Alerting* → C3-02; A10:2025 *Mishandling of Exceptional Conditions* → AUD-21 fixed (see (e)).

### OWASP API Security Top 10 (2023)

| Category | Controls found | Gaps | Status |
|---|---|---|---|
| API1 BOLA | Organisation-scoped repositories, RLS (C1 report) | — | NOT VERIFIED here |
| API2 Broken authentication | See A07 | — | NOT VERIFIED here |
| API3 BOPLA / mass assignment | `pick(body, FIELDS)` (`server/src/shared/validation.ts:193-201`) in patient (`patient.service.ts:149,185`), organisation (`organization.service.ts:70`), text suggestion (`text-suggestion.service.ts:100`); explicit field maps in payment (`payment.service.ts:64-74`), invoice (`invoice.service.ts:1009-1013`), billing settings (`billing-settings.service.ts:93-96`), consent (`consent.service.ts:111`); scope check on clinic-wide suggestions (`text-suggestion.service.ts:67`); user rows never return `password_hash` (`user.constants.ts:22`) | No exhaustive sweep of every service (about 60 take `req.body`); spot checks found none | PASS (spot) |
| API4 Unrestricted resource consumption | `/api/v1` ceiling 1200/min/IP (`app.ts:114`); `take ≤ 100` (`validation.ts:187-190`); body caps (`app.ts:118-120`, `public.router.ts:45`, webhook raw limits); multer field limits (`server/src/shared/multipart.ts:7`) | C3-03, C3-04, C3-10; `skip` has no maximum (`validation.ts:188`) | FAIL (P3 items) |
| API5 BFLA | §20 matrix replay (`server/tests/rbac/matrix.test.ts`) | — | NOT VERIFIED here |
| API6 Sensitive business flows | PoW on public writes (`server/src/shared/pow.ts:59-67`), single-use puzzle; per-recipient message caps | — | PASS |
| API7 SSRF | See A10 | C3-06, C3-07 | PASS with gaps |
| API8 Misconfiguration | See A05 | C3-09, C3-13, C3-17, C3-18 | PASS with gaps |
| API9 Inventory | Route fixtures (`server/tests/platform/routes.fixture.ts`, `tests/architecture/auth-matrix.test.ts`); dev routes gated (`server/src/modules/dev/dev.constants.ts:18-19`) | — | PASS |
| API10 Unsafe consumption of APIs | Graph replies parsed defensively (`channel.graph.ts:36-43`); signed webhooks, refused payment callbacks capped (`billing-webhook.service.ts:35-40`) | Graph path IDs only length-checked (C3-08) | PASS with P3 gap |

---

## (b) Findings

### C3-01 — Backup image cannot be built since feature 027; deploy hides the failure
- **Severity / class:** P1 · CONFIRMED BUG (static trace; confirm with `docker compose -f deploy/compose.yaml build backup`).
- **Impact:** no scheduled `pg_dump`/`age`/`rclone` backups in a fresh deployment, and no restore tooling image. `deploy.sh`
  reports the deploy as a success.
- **Failure scenario:** `deploy/compose.yaml:125-128` builds `backup` with `context: ..` (the repository root). The root
  `.dockerignore:1` (added in `d1554ea`, 2026-10-12 — after the backup image in `bf6e15c`) excludes `server/`. The
  Dockerfile then copies from the excluded folder: `deploy/backup/Dockerfile:17-22` (`COPY server/package.json
  server/package-lock.json`, `server/prisma`, `server/src`, …) and `:29-30`. With BuildKit these `COPY` lines fail with
  "not found". There is no Dockerfile-specific ignore file (`deploy/backup/Dockerfile.dockerignore` does not exist).
  `deploy/scripts/deploy.sh:103-105` runs `compose up -d backup || echo "warning: …"`, so the failure is only a warning.
  The CI drill that would catch it (`.github/workflows/ci.yml:285,347` `build api backup`) has not run since CI was
  switched off on 2026-10-18 (`docs/owner-actions.md:10`). The e2e harness builds only `api` and `web`
  (`e2e/global-setup.ts:235`).
- **Endpoint:** n/a (deployment). **Requirement:** MVP §22 / go-live backups (026 FR-024–FR-028); OWASP A08 / A03:2025.
- **Existing test:** `ci.yml` job `backup-restore` (disabled). Nothing local covers it.
- **Confidence:** high, from Docker's documented `.dockerignore` semantics. Not executed.
- **Minimal fix:** add `deploy/backup/Dockerfile.dockerignore` (BuildKit reads it in place of the root file) with an
  allow-list for `server/` and `deploy/backup/`. Another option: build from `context: ../server` and copy the scripts
  through a second named context. Make `deploy.sh` fail, or alert loudly, when `backup` does not start.
- **Regression test:** an architecture test that parses each Dockerfile's `COPY` sources and checks them against the
  `.dockerignore` that applies to that Dockerfile. Also re-enable the CI drill.
- **Owner:** ops/deploy. **Blocks production:** yes.

### C3-02 — Invitation and tenant-export tokens written to the proxy access log
- **Severity / class:** P2 · CONFIRMED BUG + DOC MISMATCH.
- **Impact:** an invitation token (valid 72 h, `server/src/modules/user/user.invitation.ts:12`) lets anyone accept the
  invitation, set the password and sign in as the invited staff member, who may be an Admin. Anyone who can read the
  access log can do this before the real invitee accepts. That covers operators, Grafana/Loki users when observability
  is on, and the hosting provider. Retention is 30 days by default.
- **Failure scenario:** the client calls `GET /api/public/invitations/<token>`
  (`client/src/api/public.ts:83`; route `server/src/modules/user/user.routes.ts:50`). The Caddy log filter only replaces
  the query (`deploy/Caddyfile:47-48` `request>uri regexp \?.* ?…`), so the path keeps the token. The same applies to
  `GET /api/v1/tenant-exports/download/<token>` (`server/src/modules/tenant-export/tenant-export.routes.ts:15`, minted at
  `tenant-export.service.ts:141-143`). That token is single-use and lasts 5 minutes, so it is low risk, but it is still
  a credential in the log. The logging runbook promises that operational logs never carry secrets
  (`docs/operations/logging.md:6-8`). ASVS 4.0.3 V7.1.1 (L1) says credentials must not be logged.
- **Existing test:** `server/tests/architecture/caddy-logging.test.ts:81` asserts the query rule only.
- **Confidence:** high.
- **Minimal fix:** in the `(access_log)` snippet, add `request>uri` regexp replacements for
  `/(invitations|tenant-exports/download)/[^/?]+` → `/$1/…`. Better still, send the invitation token in a POST body or a
  header, as the accept route already does.
- **Regression test:** extend `caddy-logging.test.ts` with these path patterns. Add a unit test that runs the Caddy
  filter regex against sample URIs.
- **Owner:** platform/ops. **Blocks production:** pilot-only (fix before open sign-up and invitations at scale).

### C3-03 — Unauthenticated, unthrottled database lookups through the CORS `Origin` header
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (resource consumption).
- **Failure scenario:** `corsPolicy()` runs at `server/src/app.ts:102`, before the per-address ceiling at `:114`. It
  calls `isAllowedOrigin` (`server/src/middleware/security.middleware.ts:25-32,116-127`) for any `Origin`. For a new
  host name this is a Redis miss, then 1–2 directory queries (`server/src/shared/tenant-hosts.ts:47-60`), then a Redis
  `SET` that is kept for 60 s even when the answer is null (`:70-75`). A single client sending random `Origin` values to
  any `/api/*` path (404s included) causes unlimited database queries and Redis keys. `public.router.ts:35-43` does the
  same.
- **Existing test:** none for the cost.
- **Confidence:** high (control flow); impact not measured.
- **Minimal fix:** move the `/api/v1` and `/api/public` address limiters ahead of the CORS policies. Only resolve
  origins whose host is under `APP_BASE_DOMAIN`, or an LRU-bounded custom-domain set loaded from the database.
- **Regression test:** a supertest that sends N distinct origins and asserts the 429 arrives before N lookups (spy on
  `directory.findByActiveDomain`).
- **Owner:** server. **Blocks production:** no.

### C3-04 — Public reads and deep readiness have no rate limit
- **Severity / class:** P3 · DEFENSE-IN-DEPTH.
- **Evidence:** `/api/public` is outside the `/api/v1` ceiling (`app.ts:99,114`). Unlimited routes:
  - `GET /api/public/challenge` (`server/src/public.router.ts:48`)
  - `GET /specialties` and `GET /plans` (cached; `server/src/modules/public/public.routes.ts:14-15`)
  - `GET /unsubscribe` (`:21`)
  - `GET /tenant-host` and `GET /tenant-logo/:slug` (database plus storage read; `server/src/modules/tenant-host/tenant-host.routes.ts:8-9`)

  `GET /health/ready` (`app.ts:133-137`) is reachable publicly through Caddy (`deploy/Caddyfile:95-106`). Each call pings
  the database, Redis and storage with no caching (`server/src/shared/health.ts:34-39`); with `STORAGE_DRIVER=s3` that
  is a billable request per call. It also tells anyone which dependency is down, and `/health` exposes the build
  revision (`app.ts:125-128`).
- **Existing test:** none.
- **Minimal fix:** add a per-address bucket on the public router. Cache the readiness result for 2–5 s and/or allow
  `/health/ready` only from monitor IPs at Caddy.
- **Owner:** server/ops. **Blocks production:** no.

### C3-05 — Client-side path traversal through route parameters
- **Severity / class:** P3 · CONFIRMED BUG (pattern reachable; low exploitability).
- **Failure scenario:** React Router decodes `%2F` back to `/` in parameter values
  (`node_modules/react-router/dist/development/chunk-OB3PAWPO.mjs:802`). API helpers paste ids into paths without
  encoding or a UUID check, for example `client/src/api/patients.ts:379,385,394,396` (`/patients/${id}`, also `PUT` and
  `DELETE`). A link such as `/patients/..%2Fusers%2F<uuid>` makes the victim's browser call `/api/v1/users/<uuid>` with
  the victim's bearer token. A destructive button pressed on that page sends `DELETE /api/v1/patients/../users/<id>`,
  which the browser resolves to `DELETE /api/v1/users/<id>`. Only the `?payment=` case was fixed
  (`client/src/pages/Subscription.tsx:19-20,61-63`).
- **Existing test:** `client/src/test/pages/Subscription.test.tsx:93` (that case only).
- **Confidence:** medium (needs a victim click; server RBAC still applies).
- **Minimal fix:** reject any request URL containing a `.`/`..` segment or `%2e` in the axios request interceptor
  (`client/src/api/client.ts`), or `encodeURIComponent` every path parameter.
- **Regression test:** an api-client unit test asserting that `/patients/../users` is refused.
- **Owner:** client. **Blocks production:** no.

### C3-06 — Operator-set SMTP host is not checked by the outbound guard
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (audit J item, still open).
- **Evidence:** `parseCredentials` checks `api_url` (`server/src/modules/channel/channel.service.ts:225-231`) but takes
  any `host`/`port` for SMTP (`:236-243`). Both `verify` (`:301-311`) and sending
  (`server/src/modules/channel/channel.driver.ts:84` → `server/src/shared/mailer.ts:71-76`) connect to it. The first 300
  characters of the error are stored and shown (`channel.service.ts:316`), so an operator can probe internal TCP ports.
  Only platform operators with `channels:write` and step-up can set it (`server/src/modules/channel/channel.routes.ts:19`);
  clinic users cannot.
- **Minimal fix:** resolve the host and refuse blocked addresses (`isBlockedAddress`); pin the vetted IP with
  nodemailer `host: ip` and `tls.servername: host`.
- **Regression test:** extend `server/tests/channels/settings.test.ts` with `host: '127.0.0.1'` and `'10.0.0.5'` → 422.
- **Owner:** server. **Blocks production:** no.

### C3-07 — Outbound HTTP guard: idle timeout only; a few IPv6 ranges allowed
- **Severity / class:** P3 · DEFENSE-IN-DEPTH.
- **Evidence:** `timeout` is a socket idle timeout (`server/src/shared/http-guard.ts:148`). An endpoint that drips one
  byte every few seconds can hold a send worker for days, up to the 256 KB cap (`:118,158-164`); there is no overall
  deadline. Ranges not blocked (`:19-26`): IPv4-compatible `::/96` (only `::/128` is blocked), deprecated site-local
  `fec0::/10`, and the discard prefix `100::/64`. The 6to4/Teredo/NAT64 fix itself is correct (`:24,41-47`).
- **Existing test:** `server/tests/shared/http-guard.test.ts:11-12,54-89`.
- **Minimal fix:** an `AbortSignal.timeout(total)` or wall-clock timer that destroys the request, and add the three
  ranges.
- **Owner:** server. **Blocks production:** no.

### C3-08 — Embedded Signup Graph IDs only length-checked
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (audit J item, still open).
- **Evidence:** `server/src/modules/channel/channel.validator.ts:32-36`. The values are put into Graph paths
  (`channel.service.ts:373-378`, e.g. `/${input.waba_id}/subscribed_apps`). The token is the clinic's own exchanged one,
  so there is no gain beyond its own Meta account. A value with a suffix (`123/`) passes the "taken by another clinic"
  check at `:364`.
- **Minimal fix:** `matches(/^\d{1,30}$/)` on `waba_id` and `phone_number_id`. **Owner:** server. **Blocks production:** no.

### C3-09 — The production refusal does not require `NODE_ENV=production`
- **Severity / class:** P3 · DEFENSE-IN-DEPTH.
- **Evidence:** `assertProductionSecretsAreSafe` (`server/src/config/env.ts:366-411`) checks `APP_ENV` only. With
  `APP_ENV=production` and `NODE_ENV=development`, three things change:
  - 500 answers carry stack traces (`server/src/middleware/error.middleware.ts:88`);
  - `DEV_QUICK_LOGIN=true` mounts password-less sign-in (`server/src/modules/dev/dev.constants.ts:18-19`, `app.ts:272`);
  - `MFA_ENFORCE_PRIVILEGED` can be switched off (`env.ts:257`).

  The shipped image sets `NODE_ENV=production` (`server/Dockerfile:25`), so the risk is a misconfiguration only.
- **Minimal fix:** in the refusal, throw when `NODE_ENV !== 'production'` or `DEV_QUICK_LOGIN` is set.
- **Regression test:** add cases to `server/tests/config/env-production.test.ts`. **Owner:** server. **Blocks production:** no.

### C3-10 — The 8 MB JSON parser runs before authentication
- **Severity / class:** P3 · DEFENSE-IN-DEPTH.
- **Evidence:** `app.ts:118` parses up to 8 MB for `/api/v1/patient-imports`, before the router's `authenticate`
  (`server/src/modules/patient-import/patient-import.routes.ts:20`). That is 8× the CPU and memory per anonymous request
  compared with the 1 MB default, inside the 1200/min/IP ceiling. `include_rows` has no length cap
  (`patient-import.validator.ts:29-30`).
- **Minimal fix:** mount the 8 MB parser inside the router after `authenticate` and the permission check; cap
  `include_rows` at the row maximum. **Owner:** server. **Blocks production:** no.

### C3-11 — CSV formula guard: list-separator bypass
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (locale-dependent; medium confidence).
- **Evidence:** the guard only looks at the first character (`server/src/shared/csv.ts:21,27`), and a cell is quoted
  only for `"`, `,`, CR or LF (`:28`). Array cells are joined with `;` (`:26`). Excel uses the system list separator for
  CSV, which is `;` in many locales. In those locales a cell such as `x;=1+1` (tags, names) is unquoted, so it splits
  and the second part is read as a formula. Payloads with quotes or commas get quoted and are safe; DDE-style payloads
  without either are not. Only staff enter this data.
- **Minimal fix:** also quote cells containing `;` or a tab, and guard each `;`-separated piece.
- **Regression test:** a `server/tests/segmentation/csv.test.ts` case with `['x', '=1+1']` tags.
- **Owner:** server. **Blocks production:** no.

### C3-12 — Landing JSON-LD written with `set:html` and `JSON.stringify`
- **Severity / class:** P3 · DEFENSE-IN-DEPTH.
- **Evidence:** `landing/src/layouts/Base.astro:54`. The data comes from `landing/src/components/pages/HomePage.astro:17-31`
  and includes operator-set plan names from the build snapshot. `JSON.stringify` does not escape `</script>`.
  Astro's hashed CSP (`landing/astro.config.mjs:29-40`) should block an injected inline script. Only operators control
  these values.
- **Minimal fix:** `JSON.stringify(data).replace(/</g, '\\u003c')`. **Owner:** landing. **Blocks production:** no.

### C3-13 — Browser policy gaps on the SPA hosts
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (audit J item for the Meta SDK, still open).
- **Evidence:** the clinic-app CSP allows `script-src https://connect.facebook.net` and Facebook frames on every page
  (`deploy/Caddyfile:80`). The SDK itself is loaded lazily by one screen (`client/src/components/messages/facebook-sdk.ts:18`).
  The clinic and console sites send no `Permissions-Policy` and no `Cross-Origin-Opener-Policy`
  (`deploy/Caddyfile:75-81,169-174`); only the API sets Permissions-Policy (`security.middleware.ts:100-108`). HSTS
  `includeSubDomains` is also sent on clinics' custom domains (catch-all `deploy/Caddyfile:149-154` imports the same
  header). For an apex custom domain this forces HTTPS on the clinic's unrelated subdomains for a year.
- **Minimal fix:** add `Permissions-Policy` and `COOP: same-origin` on both SPA sites. Drop `includeSubDomains` on the
  catch-all site. Consider serving the Embedded Signup screen from a route with its own CSP.
- **Owner:** ops. **Blocks production:** no.

### C3-14 — `clinic_system.rar` untracked and not ignored at the repository root
- **Severity / class:** P2 · COMPLIANCE QUESTION / hygiene (contents not opened).
- **Evidence:** a 2.3 MB archive dated 2026-10-25 10:38. `git check-ignore -v clinic_system.rar` returns nothing (exit 1),
  and `.gitignore` has no archive pattern. A `git add -A` (common in agent workflows) would commit it, and push it with
  the next `master` push. A project archive may contain `server/.env`, `deploy/.env`, `deploy/secrets/`, `uploads/` or a
  development database with clinic data. It is also inside the web and backup Docker build context, because the root
  `.dockerignore` (`.dockerignore:1-10`) has no `.env*`, `deploy/secrets`, `*.rar`/`*.zip` entries. It is not copied
  into the final images, since their `COPY` lines are explicit.
- **Minimal fix:** the owner inspects and moves the file out of the working tree. Add `*.rar *.zip *.7z *.tar *.tar.gz
  *.sql *.dump` to `.gitignore`, and `.env*`, `**/.env*`, `deploy/secrets`, archives to the root `.dockerignore`.
- **Owner:** repository owner. **Blocks production:** pilot-only (resolve before the next push).

### C3-15 — Ignore-file gaps
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (follow-up to the historical `.gitignore` P3).
- **Evidence:** `.gitignore:2-8` lists `.env`, `.env.local`, `.env.*.local`, `.env.production`, `.env.development` and
  `.env.staging`. Variants such as `server/.env.e2e`, `.env.prod` or `.env.backup` are not ignored (only `deploy/.env.*`
  is, `.gitignore:84-86`). `server/.env.test` is tracked deliberately and holds only test placeholders (see (d)).
- **Minimal fix:** `.env*` with `!*.env.example` and `!server/.env.test`. **Owner:** repository owner. **Blocks production:** no.

### C3-16 — No automated supply-chain or security gate (CI switched off) and weak workflow hygiene
- **Severity / class:** P2 · MISSING VERIFICATION.
- **Evidence:** the workflow keeps its triggers (`.github/workflows/ci.yml:3-9`) but was disabled on GitHub on
  2026-10-18 (`docs/owner-actions.md:10`, `docs/todo-later.md:328`, `AGENTS.md:114`). So none of these run: dependency
  audit (`ci.yml:194-215`), e2e, the backup drill (which is how C3-01 went unnoticed), and image publishing. Further
  gaps:
  - actions are pinned by major tag, not SHA (`ci.yml:20-21,236-243,398-417`);
  - there is no top-level `permissions:`, so only `publish` restricts its token (`ci.yml:394-396`);
  - nothing scans images (Trivy/Grype) and no SBOM step exists;
  - `bitnamilegacy/minio:latest` is unpinned and comes from a frozen repository (`ci.yml:77`, `deploy/compose.yaml:168`);
  - `e2e/` dependencies are never audited.
- **Minimal fix:**
  - re-enable CI (or keep a local gate script with the same steps, including `npm audit` for server, root and e2e);
  - add `permissions: contents: read` at the top of the workflow;
  - pin actions by SHA, with Dependabot to update them;
  - add an image scan step and SBOM/provenance on publish.
- **Owner:** owner/ops. **Blocks production:** pilot-only.

### C3-17 — Container hardening
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (some audit J items, still open).
- **Evidence:**
  - Base image `node:24-alpine` floats and has no digest (`server/Dockerfile:10,24`, `deploy/web.Dockerfile:8`,
    `deploy/backup/Dockerfile:14,26`). `caddy:2.11.7-alpine` is pinned by tag only (`deploy/web.Dockerfile:47`).
  - The web (Caddy) and backup images run as root; only the API sets `USER node` (`server/Dockerfile:42`).
  - Backup `apk` packages are unpinned (`deploy/backup/Dockerfile:27`).
  - The backup container receives the whole `.env` (`deploy/compose.yaml:130`), including JWT secrets it does not need.
  - Alloy mounts `docker.sock` (`deploy/compose.observability.yaml:60`); `:ro` does not stop Docker API writes.
  - The staging MinIO default password is in the compose file (`deploy/compose.yaml:173`, ports `:176-178` on all
    interfaces).
  - `npm ci` runs dependency install scripts (prisma engines download, esbuild, msgpackr-extract, unrs-resolver,
    `@parcel/watcher`).
- **Minimal fix:** pin by digest with Renovate, add a non-root user for Caddy (`setcap` for ports 80/443) and backup,
  give backup a minimal env file, use a socket proxy for Alloy, remove the MinIO password default.
- **Owner:** ops. **Blocks production:** no.

### C3-18 — Development compose exposes Postgres (known password) and Redis (no password) on all interfaces
- **Severity / class:** P3 · DEFENSE-IN-DEPTH (audit J item, still open).
- **Evidence:** `docker-compose.yml:8-13,18-21`. The same password appears in specs and CI as a test value. A
  developer's database reachable on the LAN may hold real clinic data.
- **Minimal fix:** bind to `127.0.0.1:5433` and `127.0.0.1:6379`, and set a Redis password. **Owner:** dev. **Blocks production:** no.

### C3-19 — Regression guards missing for two historical fixes
- **Severity / class:** P3 · MISSING VERIFICATION.
- **Evidence:**
  - A7-01: the field-name limits apply in all three multer instances (`server/src/modules/document/document.upload.ts:10`,
    `server/src/shared/images.ts:85-87`, `server/src/modules/clinical-exchange/clinical-exchange.upload.ts:9-11`). The
    only test is for documents (`server/tests/documents/field-names.test.ts:20-30`), and no architecture test requires
    `MULTIPART_FIELD_LIMITS` on new `multer(` calls.
  - F1: the clinical-exchange CSV exports pass `guardFormulas: true`
    (`server/src/modules/clinical-exchange/clinical-exchange.service.ts:188,263`), but no test in `server/tests/exchange/`
    asserts it.
- **Minimal fix:** an architecture test scanning for `multer(` without `MULTIPART_FIELD_LIMITS`, and for `toCsv(`
  without `guardFormulas: true`. **Owner:** server. **Blocks production:** no.

### C3-20 — A verified custom domain stays an allowed credentialed CORS origin even if re-pointed
- **Severity / class:** P3 · COMPLIANCE QUESTION / design.
- **Evidence:** the daily re-check verifies the TXT token only (`server/src/modules/tenant-domain/tenant-domain.dns.ts:20`,
  `tenant-domain.service.ts:181-196`). It does not check that the domain still points to the platform. Active custom
  domains are allowed with `credentials: true` (`security.middleware.ts:25-32,116-127`). `SameSite=Strict` host-only
  cookies (`server/src/shared/cookies.ts:39-49`) stop cookie riding across sites, so I found no direct exploit. The
  remaining risk is that a clinic owner who re-points their domain hosts their own sign-in page for people who are also
  members of other clinics (035 identities).
- **Minimal fix:** in the re-check, also confirm the A/AAAA/CNAME records point at the platform. Consider requiring the
  second factor for identities with more than one membership.
- **Owner:** product/server. **Blocks production:** no.

---

## (c) Supply-chain inventory

| Workspace | Lockfile | Engine pin | Notable runtime deps (locked) | Docker base | CI action pinning |
|---|---|---|---|---|---|
| root (client, admin, landing, packages/ui) | `package-lock.json` v3; all registry + integrity (4 workspace links) | `>=24 <25` (root, client, admin, landing); `packages/ui` none; `.nvmrc` = `24` | react 19.3.0, react-router 7.18.4, axios 1.20.0, vite 8.3.4, astro 7.3.8, @react-pdf/renderer 4.9.0, three 0.180.0, read-excel-file 5.8.8, write-excel-file 2.3.10, qrcode-generator 1.5.2, @simplewebauthn/browser 14.0.0; install scripts: esbuild, fsevents | build `node:24-alpine` (floating) → runtime `caddy:2.11.7-alpine` (tag, root user) | `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`, `docker/setup-buildx-action@v3`, `docker/build-push-action@v6`, `docker/login-action@v3` — tags, no SHA |
| server | `server/package-lock.json` v3; all registry + integrity | `>=24 <25` | express 5.2.1, body-parser 2.3.0, qs 6.16.0, path-to-regexp 8.4.2, multer 2.4.0, express-validator 7.3.2, helmet 8.3.0, cors 2.8.6, jsonwebtoken 9.0.3, bcryptjs 3.0.3, nodemailer 10.0.10, ioredis 6.0.0, bullmq 6.3.8, prisma/@prisma/client 5.22.0 (old major), @sentry/node 8.55.2 (old major, earlier moderate transitive advisories), @aws-sdk/client-s3 3.1148.0, @simplewebauthn/server 14.0.3, i18next 26.4.2, winston 3.19.0; install scripts: prisma, @prisma/engines, @prisma/client, esbuild, msgpackr-extract, unrs-resolver, @parcel/watcher | `node:24-alpine` (floating) build + runtime, `USER node` | same workflow |
| e2e | `e2e/package-lock.json` v3; registry + integrity | `>=24 <25` | dev only: @playwright/test 1.64.0, @aws-sdk/client-s3 | n/a | same; not audited |
| deploy/backup | (uses server lockfile) | — | apk: postgresql16-client, age, rclone, curl, bash (unpinned) | `node:24-alpine` (floating), runs as root; **unbuildable (C3-01)** | drill job disabled |
| compose services | — | — | postgres:15-alpine, redis:7-alpine, bitnamilegacy/minio:latest, grafana/loki:3.6.17, grafana/alloy:v1.20.1, grafana/grafana:12.4.12 | — | — |

Runtime on this machine: Node v24.12.0, which satisfies every engine range. CI state: the workflow file is active
(`push`, `pull_request`, `schedule`) but disabled on GitHub since 2026-10-18 (docs). There is no SBOM or image scanning;
`build-push-action@v6`'s default provenance only applies on push.

---

## (d) Secret scan (git history, 1,058 commits, `--all`; names and types only)

| Pattern | Result |
|---|---|
| AWS `AKIA…`; PEM private keys; `sk_live_`/`sk_test_`; Slack `xox[bpas]-`; GitHub `ghp_`/`github_pat_`; Meta `EAA…{30,}`; Google `AIza…`; `AGE-SECRET-KEY-1…`; Sentry DSN; SendGrid `SG.`; GitLab `glpat-`; npm `npm_`; master-key JSON `"k1":"<base64>"`; `whsec_` | **no match** |
| `JWT_SECRET=<value>` | `.github/workflows/ci.yml` (throwaway drill key `ci-drill-jwt-key-****`), `server/.env.test` (`tes****`, test-only), `specs/001-foundation-hardening/tasks.md`, `specs/026-pilot-readiness/quickstart.md` (`cha****` example of a refused value) — all placeholder/test |
| `postgres(ql)://user:<pw>@` | `ci.yml` (`my****` CI service password; drill role passwords `ci-drill-****`), `deploy/env.production.example` (`RE****` = REPLACE placeholders), `server/.env.test` and specs (`my****`, the local docker-compose test password), `server/tests/config/expand-env.test.ts` (`se****` test fixture) — all placeholder/test |
| `REDIS_PASSWORD=`/`SMTP_PASSWORD=`/`META_APP_SECRET=`/… long values | `ci.yml` only (`backup-restore-ci-****`, throwaway) |
| Files ever added matching `.env*`, `*.pem`, `*.key`, `*.p12`, `*.dump`, `*.rar`, `*.zip`, `secrets/` | only `client/.env.example`, `server/.env.example`, `server/.env.test` (test key names only: NODE_ENV, PORT, DATABASE_URL, REDIS_*, JWT_SECRET, … all test values) |
| Working tree (untracked) | `clinic_system.rar` (not opened, not ignored — C3-14); `deploy/.env`, `deploy/.env.e2e` exist on disk and are ignored (`.gitignore:84-86`), not opened |

---

## (e) Historical items

| Item | Fix (file:line) | Test (file:line) | Status at 75bdd10 | Reintroduced? |
|---|---|---|---|---|
| AUD-21 URIError | `server/src/middleware/error.middleware.ts:58-64` (400 `malformed_url`); `server/src/modules/platform-audit/platform-audit.registry.ts:204-207` (escape kept as written); `server/src/shared/cookies.ts:19-21` | `server/tests/platform/malformed-path.test.ts:12-41` | Fixed | No: `decodeURIComponent` appears only in those two guarded places; `res.on('finish')` listeners (`access-log.middleware.ts:16`, `audit.middleware.ts:92,113`, `platform-audit.middleware.ts:37`) do no decoding |
| A7-01 multipart index | `server/src/shared/multipart.ts:7` applied at `document.upload.ts:10`, `images.ts:85-87`, `clinical-exchange.upload.ts:9-11`; multer 2.4.0 supports the limits (`node_modules/multer/lib/make-middleware.js:269-274`) | `server/tests/documents/field-names.test.ts:20-30` | Fixed | No; no architecture guard for new instances (C3-19). Urlencoded uses qs (arrayLimit 20) — not affected |
| AUD-23 webhook limits | `server/src/app.ts:109` (3000/min/IP, fail-open); `billing-webhook.service.ts:35-40` (refused rows capped); raw limits (`webhook.routes.ts:12`, `billing-webhook.routes.ts:16-17`) | `server/tests/billing-webhook/limits.test.ts:35-49` | Fixed | No |
| F1 CSV formula guard | `clinical-exchange.service.ts:188,263` `guardFormulas: true`; every other `toCsv` caller guarded: `report.csv.ts:318`, `segment.export.ts:120-123`, `patient-import.service.ts:234`, `tenant-export.builder.ts:97`, `lead.service.ts:219-244`, `platform-audit.service.ts:147-160`, `platform-billing.revenue.ts:148-151`, `platform-tenant.service.ts:136-139`; client XLSX writes values as strings (`client/src/components/exchange/buildXlsx.ts:16-25`) | segmentation/reports/patient-imports/platform csv tests; none for clinical exchange (C3-19) | Fixed | No; separator bypass is a new P3 (C3-11) |
| P3 `?payment=` path traversal | `client/src/pages/Subscription.tsx:19-20,61-63` (UUID only) | `client/src/test/pages/Subscription.test.tsx:93` | Fixed for that parameter | **Pattern remains** for route params generally (C3-05) |
| `.gitignore` P3 | `.gitignore:2-8` | none | Fixed as described | Partial: other `.env` variants and archives not covered (C3-14, C3-15) |
| 6to4/Teredo/NAT64 guard | `server/src/shared/http-guard.ts:24` (`2001::/32`, `64:ff9b::/96`, `64:ff9b:1::/48`), `:41-47` (6to4 by embedded IPv4); pinned vetted lookup `:76-89`; no redirects `:152-155` | `server/tests/shared/http-guard.test.ts:11-12,54-89` | Fixed | Remaining J items open: SMTP host (C3-06), `::/96` / `fec0::/10` / overall deadline (C3-07), Graph IDs (C3-08), Meta SDK CSP (C3-13), unpinned actions/permissions (C3-16), backup env/Alloy socket/MinIO defaults (C3-17), dev compose bind (C3-18), `NODE_ENV`-keyed fallbacks (C3-09) |
| A7-02 document authorization (claimed "none found") | keys server-built (`document.service.ts:121-131`), basename + 255 cap (`:124-125`), viewer-scoped reads (`:205-221`), root-escape guard (`server/src/shared/storage.ts:57-63`), `isImageKey` rejects `..` (`images.ts:31-32`), `fileResponse` attachment unless previewable + nosniff + `CSP: sandbox` (`server/src/utils/response.ts:141-171`) | `server/tests/documents/{privacy,signature,storage}.test.ts` | Consistent with the claim (spot) | — |

---

## (f) Checks

| Check | Result |
|---|---|
| Raw SQL injection (`$queryRawUnsafe`, `Prisma.raw`, string-built SQL) in request paths | PASS |
| `child_process` / `eval` / `new Function` reachable from requests | PASS (only `git rev-parse` at boot) |
| User-controlled `RegExp` construction | PASS (all static) |
| Mass assignment (`data: req.body`, body spreads) | PASS (spot checks: patient, organisation, consent, billing settings, payment, invoice, microbiology, text suggestion) |
| HTML sinks (`dangerouslySetInnerHTML`, `innerHTML`, `set:html`) with user data | PASS (QR SVG only, allow-listed by `client/src/test/architecture.test.ts:43-51`); landing `set:html` P3 (C3-12) |
| E-mail HTML/header injection | PASS (text-only mail; nodemailer encodes headers — library behaviour, NOT VERIFIED by a test) |
| Sandbox payment page escaping | PASS (`billing-webhook.page.ts:9-22`; strict CSP `response.ts:84-89`) |
| Open redirects (sign-in return, hand-over, payment return, mailed links, Host header) | PASS (`sessionReturn.ts:35-39`; `auth.handoff.ts:40-46`; `subscription.service.ts:44`; `app-url.ts:9-18`; no `req.hostname`/`Host` reads in `server/src`) |
| SSRF on clinic/operator-entered HTTP URLs | PASS (gaps: C3-06, C3-07) |
| Upload type sniffing / SVG refused / path traversal in keys | PASS |
| Download headers (attachment default, nosniff, sandbox CSP, CR/LF-safe filename) | PASS |
| Tenant export download token (single-use, 5 min, hashed) | PASS (logged in path — C3-02) |
| Helmet/API headers | PASS |
| Caddy headers on all sites + catch-all | PASS with P3 gaps (C3-13) |
| CORS allowlist / no reflect-all / credentials | PASS (cost issue C3-03; design C3-20) |
| CSRF on cookie routes | PASS (`security.middleware.ts:53-80`) |
| Rate-limit coverage: auth, webhooks, public writes, messages, imports | PASS |
| Rate-limit coverage: public reads, `/health/ready`, pre-limiter CORS lookups | FAIL (P3: C3-03, C3-04) |
| Pagination caps (`take ≤ 100`) | PASS; `skip` unbounded (P3) |
| JSON body limits | PASS; 8 MB pre-auth (C3-10) |
| Proof-of-work (signed, single use, bounded) | PASS |
| Lockfile integrity / registry-only sources | PASS |
| Engine pins vs Node 24 | PASS |
| Docker: non-root API image | PASS; Caddy/backup root, floating base (C3-17) |
| Backup image buildable | **FAIL (C3-01)** |
| CI active / least-privilege token / SHA-pinned actions / image scan / SBOM | FAIL (C3-16) |
| Secrets in git history | PASS (placeholders/test values only) |
| `.gitignore` / `.dockerignore` coverage | FAIL (C3-14, C3-15) |
| `npm audit` results | NOT VERIFIED (main agent runs it) |

---

## (g) Test files to execute (main agent)

Server (run per file on this machine):
- architecture: `tests/architecture/security.test.ts`, `tests/architecture/caddy-logging.test.ts`,
  `tests/architecture/caddy-domains.test.ts`, `tests/architecture/caddy-platform.test.ts`,
  `tests/architecture/caddy-public-site.test.ts`, `tests/architecture/routing.test.ts`,
  `tests/architecture/envelope.test.ts`;
- security: `tests/security/headers-cors.test.ts`, `tests/security/cross-site-limits.test.ts`,
  `tests/security/client-ip.test.ts`, `tests/security/no-secrets.test.ts`, `tests/security/route-case.test.ts`;
- outbound guard and malformed paths: `tests/shared/http-guard.test.ts`, `tests/platform/malformed-path.test.ts`;
- documents: `tests/documents/field-names.test.ts`, `tests/documents/signature.test.ts`,
  `tests/documents/privacy.test.ts`, `tests/documents/storage.test.ts`;
- webhooks: `tests/billing-webhook/limits.test.ts`, `tests/webhooks/signature-routing.test.ts`;
- CSV exports: `tests/segmentation/csv.test.ts`, `tests/reports/csv.test.ts`, `tests/reports/csv-export.test.ts`,
  `tests/patient-imports/rows.test.ts`;
- public router: `tests/public/pow.test.ts`, `tests/public/router.test.ts`;
- configuration and dev routes: `tests/config/env-production.test.ts`, `tests/dev/quick-login-guard.test.ts`;
- other: `tests/channels/settings.test.ts`, `tests/tenant-export/export.test.ts`, `tests/middleware/error.test.ts`.

Client: `src/test/architecture.test.ts`, `src/test/pages/Subscription.test.tsx`. Landing: `landing/test/*`.

Not runnable here but needed: `docker compose -f deploy/compose.yaml build backup` (C3-01) and
`npm audit --omit=dev` in `server/`, the root and `e2e/`.
