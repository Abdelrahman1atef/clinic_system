# 03 — Security and tenancy

**Commit:** `75bdd10` · Working papers: `evidence/C1-rls-tenancy.md` (database isolation), `evidence/C2-auth-rbac-platform.md`
(authentication, RBAC, platform realm), `evidence/C3-appsec-supplychain.md` (application security, supply chain).
Main-agent re-checks: `evidence/verification-ledger.md`. Executed results: §8 below and `05-test-execution-and-coverage.md`.

## 1. Verdict

| Property | Result |
|---|---|
| Cross-tenant read or write of clinical/financial data | **No path found** (static, all 106 models, every bypass use, every job) — confirmed by the executed RLS / isolation suites in §8 |
| Fail-closed without tenant context | **Reads: PASS** (policy compares to `NULLIF(current_setting('app.organization_id', true), '')::uuid` → NULL → no rows). **Writes: no test** (C1-13) |
| Unauthorised platform privilege | **None found** (separate secret/audience/cookie, TOTP/passkey, step-up, allowed addresses at Caddy and API) |
| Admin → Owner takeover (AUD-18/19) | Fixed for the grants spec §6 r26 lists; **residual**: `domains:write` / `organization:write` not Owner-only in code (SEC-02) |
| Public-device exposure | **Hall TV holds a full staff session (TEN-01, P1)** |
| Known-exploitable dependency in production | `body-parser` high advisory, unauthenticated reachable (SEC-01, P1) |
| Supply-chain gate | **Absent** — CI off, no SBOM/image scan, floating base images (REL-01, SEC-10) |

## 2. OWASP mapping (Top 10 2021 / 2025 additions, API Top 10 2023)

Full table with file:line in `evidence/C3-appsec-supplychain.md` §(a). Condensed:

| Category | Status | Main evidence / gap |
|---|---|---|
| A01 Broken access control / API1 BOLA / API5 BFLA | PASS (static) + executed RBAC/isolation suites (§8) | §20 matrix 378/378 cells match `config/permissions.ts` (T2); `tests/rbac/matrix.test.ts` replays it; gaps: TEN-01, SEC-02, TEN-03 coverage, C3-05 client path params |
| A02 Cryptographic failures | PASS with gap | HS256 pinned, host-only Secure/HttpOnly/SameSite=Strict cookies, AES-256-GCM sealed secrets with org+channel AAD; gap: tokens in proxy logs (SEC-06) |
| A03 Injection | PASS | No `$queryRawUnsafe` in request paths (only `cli/db-roles.ts:54`, fixed statements); bound `Prisma.sql`; text-only mail; CSV formula guard (F1) on every server export; P3: `;` separator bypass (C3-11), JSON-LD `set:html` (C3-12) |
| A04 Insecure design / API4 / API6 | PASS with P3 gaps | PoW + per-address/contact limits on public writes; `take ≤ 100`; gaps: unthrottled public reads and `/health/ready`, CORS-origin lookups, 8 MB parser before auth |
| A05 Misconfiguration / API8 | PASS with gaps | helmet CSP `default-src 'none'`; Caddy CSP/HSTS; platform API 404 on the clinic host (AUD-06); gaps: refusals keyed on `APP_ENV` not `NODE_ENV` (SEC-13), no Permissions-Policy/COOP on SPA hosts |
| A06 Vulnerable components | **FAIL** | `npm audit --omit=dev` server: 2 high (body-parser reachable → SEC-01; multer not reachable), 23 moderate (nodemailer, @sentry/node/OpenTelemetry chain); root/e2e prod: 0. Dev-only criticals (vitest/tinypool, handlebars) |
| A07 Identification & authentication / API2 | PASS with P2/P3 gaps | atomic lock-out slots (AUD-22), enumeration-safe timing (AUD-05), rotation + 20 s grace + reuse detection, revoked-before fails closed on Redis error; gaps: login CSRF (SEC-03), no clinic session timeout (SEC-05), invited-membership interference (SEC-04) |
| A08 Software & data integrity / **A03:2025 supply chain** | **FAIL** | lockfiles with integrity; but actions by tag, no `permissions:`, no SBOM/scan, CI off, base images by floating tag; backup image unbuildable (BKP-01) |
| A09 Logging & monitoring | FAIL | redaction by key + value, route patterns in access log; gaps: path tokens in Caddy log (SEC-06), no alerting by default (OPS-01), audit entries can be lost / opt-in registry (AUDT-01) |
| A10 SSRF / API7 | PASS with P3 gaps | `shared/http-guard.ts` resolves, checks and pins every address, no redirects, 6to4/Teredo/NAT64 blocked; gaps: SMTP host unchecked, no overall deadline |
| **A10:2025 exceptional conditions** | PASS | AUD-21 `URIError` fix present, `tests/platform/malformed-path.test.ts` |
| API3 property-level / mass assignment | PASS (spot) | `pick(body, FIELDS)` and explicit field maps; no `data: req.body` found |
| API9 inventory | PASS with doc gap | route fixtures for platform and auth matrix; no OpenAPI although spec §2 promises it (P3) |
| API10 unsafe consumption | PASS with P3 | Graph replies parsed defensively; signed callbacks; refused callbacks capped (AUD-23) |

CORS is treated as a browser policy only; every API control above is enforced server-side regardless of client.

## 3. PostgreSQL tenant isolation (C1)

| Item | Finding | Evidence |
|---|---|---|
| Coverage | 106 models; 84 tables carry `organization_id`; 82 of them **plus `organizations`** have RLS ENABLED + FORCED with one policy; exceptions `leads`, `platform_audit_logs` are on the reviewed exempt list | `evidence/C1-rls-tenancy.md` §(a); `shared/tenant-tables.ts` |
| Policy | `USING` and `WITH CHECK` both `organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid` | migration `20261014100200_row_level_security` + later table migrations |
| Child tables | 30 child tables filled by a `BEFORE INSERT` trigger from the parent **only when empty**; FKs single-column → DB does not stop a child pointing at another tenant's parent (C1-08, P3; app checks parents first) | |
| Setting the tenant | every query (raw included) runs in a transaction that sets the GUC locally (`config/db.ts:42-48,60-78`); no pooled carry-over; tenant comes only from the signed JWT (`auth.middleware.ts:54,72`) | `tests/config/db-rls.test.ts` |
| Roles | `clinic_app` no BYPASSRLS, not owner; `clinic_bypass` BYPASSRLS; migrations as owner; `identities` REVOKEd from `clinic_app`; **but `clinic_app` has DML on all other exempt platform tables** (SEC-07) | `prisma/roles.sql:32-41` ✔ |
| Bypass client | allow-listed by direct-import test; indirect helpers (`withOrganization`, `basePrisma`) unguarded (C1-09) | `tests/architecture/bypass-usage.test.ts:50` |
| Unsafe SQL | only `cli/db-roles.ts:54` (fixed statements) | |
| Jobs | each job lists organisations through the bypass client, then works inside `runAsOrganization`; no job takes a tenant id from a client | `evidence/C1` §(e) |
| Caches / storage / logs | cache keys `cacheKey(orgId, …)`; storage keys built server-side org-first; reads don't re-check the prefix (C1-11, P3); path tokens in Caddy log (SEC-06) | |
| Branches | **not an access boundary** inside a clinic (TEN-02, owner decision) | `branch.service.ts:54-58` |
| Credentials in containers | API and backup hold the owner `DATABASE_MIGRATION_URL` via the shared `.env` (SEC-08) | `deploy/compose.yaml:86,99,130` ✔ |

## 4. Authentication, sessions, platform realm (C2)

Statically sound: HS256 pinned; clinic access 15 min + refresh in `clinic_rt` (HttpOnly/Secure/SameSite=Strict, path
`/api/v1/auth`, host-only — a custom domain cannot obtain another clinic's cookie); rotation is atomic (Lua), 20 s grace,
reuse revokes all; revoked-before marker fails closed with 503 when Redis is down; chooser and hand-over codes single-use
and bound; `/auth/switch` re-checks membership, tenant status and factor and is refused in a support session; TOTP ±1
step with replay protection, hashed single-use recovery codes; operator realm with its own secret/audience/issuer, 15-min
idle timeout, 5-min step-up, passkey origin/RP-ID pinned, allowed addresses at Caddy (`deploy/Caddyfile:95-112`) and API;
every clinic router case-sensitive (`app.ts:90`); every authenticated clinic route has a permission guard or a documented
self-service/service-checked rule.

Open: SEC-02 (Owner-only list incomplete), SEC-03 (login CSRF on reset-password/factor routes), SEC-04 (invited
memberships), SEC-05 (no clinic idle/absolute timeout), SEC-12 (support-session deny list), TEN-01 (hall TV), and the
P3 list in `08` (C2-06…C2-17).

## 5. Historical security items (re-adjudicated at HEAD)

"FIXED IN CODE + TEST" = fix located and a test exercising it exists; the run status is in §8.

| Item | Status | Fix | Test |
|---|---|---|---|
| AUD-01 clinic audit skipped by URL case | FIXED IN CODE + TEST; no regression in 034–041 | `app.ts:90`, every `Router({caseSensitive:true})` | `architecture/routing.test.ts`, `security/route-case.test.ts` |
| AUD-02 platform audit by URL case | FIXED IN CODE + TEST | `platform.router.ts:29` | `security/route-case.test.ts:43`, `platform/audit.test.ts:32` |
| AUD-03 support deny list by case | FIXED IN CODE + TEST; list not extended for 034/035 (SEC-12) | case-sensitive routing | `support-sessions/read-only.test.ts` |
| AUD-04 e-mail case | FIXED IN CODE + TEST | `identity.repository.ts:28` | `auth/email-case.test.ts` |
| AUD-05 enumeration by timing | FIXED IN CODE + TEST; enumeration via 423 / `identity_exists` remains (P3) | `auth.service.ts:34,241,575` | `auth/email-case.test.ts:70` |
| AUD-06 platform API on clinic host | FIXED IN CODE + TEST | `deploy/Caddyfile:95-112` | `architecture/caddy-platform.test.ts` |
| AUD-18 Admin → Owner takeover | FIXED IN CODE + TEST | `user.service.ts:248,330`, `mfa.service.ts:202` | `users/owner-rail.test.ts` |
| AUD-19 Owner-only grants | FIXED for the listed grants; **gap SEC-02** | `role.service.ts:15-19,59-62` | `users/owner-rail.test.ts:54-79` |
| AUD-21 malformed `%` crash | FIXED IN CODE + TEST | `error.middleware.ts:58-64`, `cookies.ts:36-41` | `platform/malformed-path.test.ts` |
| AUD-22 parallel guess burst | FIXED for clinic sign-in and factor; residual on current-password and operator paths (P3) | `auth.service.ts:224-276` | `auth/attempt-burst.test.ts` |
| AUD-23 webhooks unlimited | FIXED IN CODE + TEST | `app.ts:109`, `billing-webhook.service.ts:35-40` | `billing-webhook/limits.test.ts` |
| A1-3 sign-in accepted HTML forms | FIXED for login and choose; **open for reset-password and factor routes (SEC-03)** | `auth.routes.ts:41,56` | `security/cross-site-limits.test.ts` |
| A7-01 multipart sparse array | FIXED in all three multer instances; no guard for new instances (P3) | `shared/multipart.ts:7` | `documents/field-names.test.ts` |
| A11a-1 console idle timeout | FIXED IN CODE + TEST | `platform-auth.service.ts:278-279` | `platform/auth.test.ts` |
| A3-3 / A6-01 hub read audit | FIXED IN CODE + TEST | `audit.registry.ts:78` | `hub/continuity.test.ts` |
| Invitation GETDEL | FIXED IN CODE + TEST | `user.invitation.ts:38-42` | `invitations/accept-race.test.ts` |
| F1 CSV formula guard | FIXED on every server export; no test for clinical-exchange export | `shared/csv.ts:21-29` | `segmentation/csv.test.ts` |
| `?payment=` path traversal | FIXED for that parameter; pattern remains for route params (C3-05, P3) | `Subscription.tsx:19-20,61-63` | `client …/Subscription.test.tsx` |
| 6to4/Teredo/NAT64 guard | FIXED IN CODE + TEST | `http-guard.ts:24,41-47` | `shared/http-guard.test.ts` |
| AUD-07 backups under FORCE RLS | FIXED IN CODE (dump as `clinic_bypass`); **end-to-end not working — image unbuildable (BKP-01)** | `backup.sh:13-14,33`, `restore.sh:68` | `architecture/backup-role.test.ts` (static) |
| AUD-14 nested queries in transactions | PARTIAL (money/booking only; detector warns) | `config/db.ts:21-43` | `config/nested-query.test.ts` |
| §J `clinic_app` grants on platform tables | OPEN (SEC-07) | — | — |

## 6. Required isolation suite — what exists and what is missing

Existing (C1 §(h)): DB-layer contract as `clinic_app` (`rls/contract.test.ts`), catalogue checks (`architecture/rls`,
`tenant-tables`, `bypass-usage`, `tenant-scope`), app-client GUC behaviour (`config/db-rls`), branch-id refusal on 19
routes (`tenancy/branch-scope`), hand-picked API foreign-id routes (`isolation/tenant-routes`), cache tenancy, and
per-module cross-org tests.

| Required property | Status |
|---|---|
| two-tenant, DB layer | covered |
| two-tenant, API layer — every `:id` route | **gap** (hand-picked only) |
| two-branch boundary | **by design not enforced** (TEN-02) |
| cross-role × cross-tenant | partial |
| foreign ids in path — downloads, derm photos, clinical exports, cohort ids, microbiology, research, appointment call/check-in/admit, payments/refunds/credit notes/allocations, data requests, domains, notifications | **gap** |
| foreign ids in query/body arrays (`patient_id`, `allocations[].invoice_id`, cohort `patient_ids`, `appointment_id` on check-in invoice) | partial |
| DB rejects child → foreign parent | **gap** (C1-08) |
| support token for A reads nothing of B | **gap** |
| background jobs with two orgs (communication tick, campaign runner) | partial |
| fail-closed writes without context | **gap** (C1-13) |
| hall display least privilege | **gap** (TEN-01) |

Proposed tests (to write in the remediation task, not in this audit): `isolation/route-sweep.test.ts`,
`rls/parent-tenant.test.ts`, `rls/fail-closed-writes.test.ts`, `rls/policy-exact.test.ts`, `rls/grants.test.ts`,
`isolation/downloads.test.ts`, `isolation/jobs.test.ts`, `support-sessions/isolation.test.ts`,
`waiting-room/display-scope.test.ts`, `architecture/bypass-transitive.test.ts` — assertions in `evidence/C1` §(h).

## 7. Secrets and repository hygiene

- History scan (1,058 commits, all branches) for AWS, PEM, Stripe, Slack, GitHub, Meta, Google, age, Sentry, SendGrid,
  GitLab, npm keys and the master-key format: **no match**. `JWT_SECRET=` / `postgres://user:pw@` hits are
  placeholders or CI/test values. Committed env files: `client/.env.example`, `server/.env.example`, `server/.env.test`.
- `clinic_system.rar` (2.3 MB) untracked and **not ignored** at the repository root — not opened by this audit (SEC-09).
- One working-paper agent printed a non-secret line (`UPLOAD_DIR=/app/uploads`) from the git-ignored `deploy/.env`
  while grepping; no secret was displayed. Recorded for transparency.

## 8. Executed security / tenancy tests

Filled from the server run (see `05` for commands, environment and the full table).

| Area | Test folders | Result at HEAD |
|---|---|---|
| Row-level security / roles | `rls`, `architecture/rls.test.ts`, `architecture/tenant-tables.test.ts`, `architecture/bypass-usage.test.ts`, `architecture/tenant-scope.test.ts`, `config` | PASS (96) |
| Tenant isolation | `isolation`, `tenancy` | PASS (93) |
| Architecture guards (routing, envelope, security, logging, Caddy) | `architecture` | PASS (486) |
| Authentication / sessions | `auth`, `mfa`, `passkeys`, `identity`, `invitations`, `signup` | PASS (134) |
| RBAC / Owner rules | `rbac`, `users`, `organizations` | PASS (1682) |
| Security controls | `security`, `middleware` | PASS (30) |
| Platform realm / console | `platform` | PASS (755) |
| Support sessions | `support-sessions` | PASS (77) |
| Tenant status / entitlements / limits | `tenant-status`, `entitlements`, `limits`, `feature-flags`, `trials` | PASS (396 + 42 on isolated re-run) |
| Webhooks | `webhooks`, `billing-webhook` | PASS (32) |
| Observability / redaction | `observability` | PASS (149) |
