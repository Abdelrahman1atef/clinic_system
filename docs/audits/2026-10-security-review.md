# Security review — pilot readiness (026 US2, D20, FR-016)

> OWASP Top 10 (2021)-shaped review of the codebase as it stands on `026-pilot-readiness` after Phases 1–4
> (T001–T030): request hardening (headers, CORS, body limits), cookie sessions (US1), request reference and
> redacted logging, organisation-scoped caching, and the production guard. Scope follows FR-016: authentication
> and sessions, access control (§20 replay, cross-organisation isolation), injection, uploads/downloads, exports,
> headers/CSP, dependencies, logging. Every **Critical**/**High** finding is fixed in this feature with a test
> written first (T032); **Medium**/**Low** findings are listed with the feature expected to address them.

## Method

- Read the relevant module's service/repository/controller for each OWASP category, cross-checked against its
  existing test suite (`npx jest <path>` to confirm the suite is green before judging a path safe).
- Ran the full RBAC §20 replay (`server/tests/rbac/matrix.test.ts`, 1279 assertions) and the architecture guards
  (`server/tests/architecture/*.test.ts`, `client/src/test/architecture.test.ts`) — both green.
- Ran `npm audit --omit=dev --audit-level=high` in `server/` and `client/`.
- Spot-checked two-organisation isolation on modules added since feature 021 (microbiology, research analytics,
  notifications, campaigns/segments, reports, clinical-exchange) by reading their repository query shape (every
  lookup scoped by `organization_id`/`branch.organization_id`) and by running their existing cross-organisation
  tests (`campaign-create.test.ts`, `campaign-tracking.test.ts`, `notifications.test.ts`).
- No findings were fabricated to fill the table: a category with no finding below was checked and judged sound,
  with the evidence noted in *Checks performed*.

## OWASP Top 10

| # | Area | Checks performed | Findings | Severity | Fix / owner |
|---|---|---|---|---|---|
| A01 | Broken access control | §20 permission matrix replay (1279 assertions, green); JWT `requirePermission`/`requirePermissions`/`requireAnyPermission` on every route; cross-organisation 404s spot-checked on routes added since 021 (campaigns, segments, notifications, microbiology, research analytics — each repository query is scoped by `organization_id`/`branch.organization_id`, confirmed in `campaign-create.test.ts`, `campaign-tracking.test.ts`, `notifications.test.ts`); refresh/logout guarded by `requireSameSiteRequest` (cookie + `Origin`/`Referer` + `X-Requested-With`, no JWT needed by design — 026 R2) | None | — | — |
| A02 | Cryptographic failures | Passwords bcrypt-hashed; refresh/reset tokens stored in Redis keyed by `sha256(token)`, never the raw value (`hashed-tokens.test.ts`); JWT `HS256` pinned at every `jwt.verify` call (architecture rule 6); session cookie `HttpOnly`/`SameSite=Strict`/`Secure` (per `COOKIE_SECURE`); production refuses to start with a short/example `JWT_SECRET`, empty `REDIS_PASSWORD` or `COOKIE_SECURE=false` (`env-production.test.ts`); webhook signature compared with `crypto.timingSafeEqual` (`webhook.service.ts`) | None | — | — |
| A03 | Injection | Architecture rule 4: no `$queryRawUnsafe`/`$executeRawUnsafe`/`Prisma.raw(` anywhere in `server/src` (every raw query is a tagged template or a `Prisma.sql` fragment with every value bound — `report.repository.ts`, `segment.repository.ts`, advisory-lock calls); CSV exports use `shared/csv.ts` `toCsv`'s formula guard (`report.csv.ts`, `segment.export.ts` pass `guardFormulas: true`) | **F1** `clinical-exchange.service.ts` calls `toCsv(rows)` twice (`exportPatient`'s CSV branch, `exportCohort`) without `guardFormulas: true`. Not exploitable today — every exported field is a Prisma **enum** (`ToothConditionType`, `ToothConditionSeverity`, tooth status) or a fixed surface code, never free text (the one free-text column, `description`, is never included) — but it is inconsistent with the project's own rule that every CSV export goes through the guard, and silently stops being safe the day a free-text column is added to either export | Low | `clinical-exchange` CSV exports (021 US14) — add `guardFormulas: true` to both `toCsv(rows)` calls next time that module is touched |
| A04 | Insecure design | Rate limiting (sign-in/forgot/reset/refresh/general API) with fail-closed auth buckets and a fail-open general bucket (deliberate availability trade-off, R8); account lockout independent of per-address limits; grace + reuse detection on refresh rotation; single-use, 60-minute, hashed reset tokens | None | — | — |
| A05 | Security misconfiguration | `helmet` CSP `default-src 'none'; frame-ancestors 'none'`, `frameguard: deny`, `referrerPolicy: no-referrer`, `crossOriginResourcePolicy: same-origin`, `Permissions-Policy`, HSTS only when `APP_ENV=production` (`helmetOptions`, T030); CORS allowlist (`CLIENT_URL` + `CORS_ORIGINS`), `credentials: true`, no reflect-all (`headers-cors.test.ts`); JSON/urlencoded body capped at `MAX_JSON_BODY` (413 `payload_too_large`); production refuses default/example secrets (`env-production.test.ts`) | None | — | — |
| A06 | Vulnerable components | `npm audit --omit=dev --audit-level=high`: **server** — 0 high/critical (exit 0); 22 **moderate** findings, all transitive through `@sentry/node`'s optional OpenTelemetry instrumentation packages (`GHSA-8988-4f7v-96qf`, `GHSA-qqmp-wf37-98f9` — unbounded memory in W3C Baggage parsing / a `db.user` span attribute leak). `@sentry/node` is loaded with `await import()` only when `ERROR_TRACKING_DSN` is set (R15) — these packages never load otherwise, and even loaded they only affect Sentry's own outgoing telemetry, not request handling. **client** — 0 vulnerabilities | **F2** 22 moderate, transitive, inactive-unless-configured dependency findings (not Critical/High; see above) | Medium | Tracked for the next `@sentry/node` version bump (no behaviour change available today without a breaking major version per `npm audit fix --force`) — not a 026 blocker |
| A07 | Identification & authentication failures | Account lockout after `LOGIN_MAX_FAILURES`; per-address + per-account counters independent (`rate-limits.test.ts`); forgot-password answers identically (200, same message) whether the e-mail is known or not (`reset.test.ts`); reset tokens single-use, hashed, 60-minute TTL | **F3** `authService.loginUser` skips `bcrypt.compare` entirely for an unknown e-mail (`auth.service.ts:114-120`) — a measurable timing gap between "unknown account" (immediate 401) and "known account, wrong password" (~tens of ms for the bcrypt round) that could support account-enumeration by timing, independent of the uniform *response body* (which is already identical). Partly masked by the account-lockout path (a locked known account also answers fast), and of limited practical value here — the candidates are clinic staff e-mails (owner/admin/doctor/receptionist/accountant/assistant), not a public self-registration pool, and sign-in is already rate-limited per address | Medium | Next session-hardening pass on `auth.service.ts loginUser` — compare the presented password against a fixed dummy bcrypt hash when the account is unknown, so every rejection path costs the same bcrypt round |
| A08 | Software & data integrity | Refresh-token reuse detection revokes every session of the user (`rotation-grace.test.ts`); `authenticate` checks `auth:revoked-before:<user>` against the token's `iat_ms` so a revoked/changed-password session dies immediately (`revocation.test.ts`); migrations applied only through `prisma migrate deploy`/`migrate dev`, never `db push` | None | — | — |
| A09 | Logging & monitoring failures | `shared/redact.ts` deep-walks log metadata and blanks any key matching password/token/secret/authorization/cookie/phone/national-id/e-mail/clinical-note patterns, truncates long strings, strips query strings from `url`/`path` (`redaction.test.ts` sends each sensitive field through a failing route and asserts none reaches the captured transport); `access-log.middleware.ts` logs only method/path (no query)/status/duration/size — never the body; every response carries `X-Request-Id`/`reference` for support correlation without needing to log request contents | None | — | — |
| A10 | Server-side request forgery | No user-supplied URL is ever fetched server-side (mail/WhatsApp/SMS providers use fixed, configured endpoints; the webhook module only *receives* calls, authenticated by HMAC) | None | — | — |

**Updates since this review (2026-11-06, DOC-02 / SEC-11).**
- **A10 (SSRF):** the sentence above was true of the 026 state. Since 027 / 028 the per-clinic SMS and Meta Graph endpoints that a clinic's channel settings name are outbound requests, guarded by `server/src/shared/http-guard.ts` (private, loopback and link-local ranges refused; used by `shared/channels/http-sms.ts`, `post-json.ts`, `modules/channel/channel.service.ts`, `channel.graph.ts`). The project audit (`docs/audits/2026-10-25-production-readiness/`) re-reviewed it and found two gaps: an operator-entered SMTP host is not covered by the guard, and NAT64 ranges are not in its list.
- **A06 (components):** `@sentry/node` was upgraded 8.55 to 11.11 (SEC-11), which cleared the OpenTelemetry advisories listed above; `handlebars` (critical, a ts-jest dependency), `follow-redirects` (high), `vitest` / `tinypool` (critical, dev) and `write-excel-file` / `archiver` were fixed by their own upgrades. What `npm audit` still lists is dev tooling only (the jest chain and nodemon, whose offered fixes are downgrades).

## Uploads, downloads and private documents (FR-016, in addition to the Top 10)

- **Type sniffing**: `shared/file-signature.ts detectFileType` derives the stored MIME type and extension from the
  file's own magic bytes (JPEG/PNG/TIFF/PDF/DICOM), never from the client's declared `Content-Type` or file name
  (`tests/documents/signature.test.ts`).
- **`Content-Disposition`**: `fileResponse` (`utils/response.ts`) strips non-printable-ASCII characters (including
  CR/LF) from the ASCII filename fallback and percent-encodes the UTF-8 `filename*` — no header-injection surface
  from a hostile upload file name.
- **Private documents**: category-gated read access (`documents:read_private`) enforced server-side in the service
  layer, not just hidden in the UI (unchanged from feature 012, exercised by `tests/documents/privacy.test.ts`).
- **Downloads keep their own CSP**: `fileResponse` sets `Content-Security-Policy: sandbox`, which the new global
  `helmet` CSP does not override (`headers-cors.test.ts` — *file (download) response*).

## Fixed in this feature (T032)

> **Update 2026-10-20** (project audit, `docs/audits/2026-10-19-project-audit.md`): **F1** fixed (both clinical CSV
> exports use `guardFormulas: true`) and **F3** fixed (a dummy bcrypt compare for an unknown account, the
> forgot-password mail no longer awaited on either path — audit AUD-05); **F2** re-measured in that audit's gate.

No Critical or High finding was found. **F1** and **F3** are Low/Medium and are left for their noted owner
features per the process above; nothing in this review required a code change beyond what T030 already shipped
(security headers, the CORS allowlist, and the body-size limit, each covered by `headers-cors.test.ts` and the
architecture rules 4–6 added in `security.test.ts`).

## Dependency audit output (reference)

```
server: npm audit --omit=dev --audit-level=high → exit 0 (0 high/critical; 22 moderate, all transitive via
  @sentry/node's optional OpenTelemetry instrumentation — GHSA-8988-4f7v-96qf, GHSA-qqmp-wf37-98f9)
client: npm audit --omit=dev --audit-level=high → found 0 vulnerabilities
```
