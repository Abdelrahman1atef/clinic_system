# Research: Tenant Data Lifecycle and Domains (034)

Code facts come from a survey of the repository on 2026-10-20 (paths in each decision). External facts were checked
online the same day (sources at the end).

## R1 — Export archive format

- **Decision**: one `.tar.gz` archive written by a small in-house ustar writer streamed through Node's built-in gzip,
  first to a temporary file, then stored with a new streaming `FileStorage.putFile(key, path, contentType)`.
- **Rationale**: the server has no zip library (`server/package.json`; `archiver`/`jszip` exist only under the client's
  dependencies); tar is a 512-byte-header format that is simple to write correctly and to stream; Windows 11, macOS and
  Linux open `.tar.gz` natively. `FileStorage.put` takes a whole `Buffer` (`shared/storage.ts:22`), unusable for a 2 GB
  archive; a file-backed put lets the local driver rename and the S3 driver send a stream with a known length.
- **Alternatives**: add `archiver` (new dependency, zip64 needed past 4 GB); write zip by hand (central directory,
  zip64 — more code and risk); keep the archive in memory (fails on pilot-size clinics).

## R2 — What an export contains

- **Decision**: every model with an `organization_id` column except platform-internal ones, read through the
  application client inside `runAsOrganization` (row-level security applies), page by page by id; each area written
  as `data/<table>.json` (array) and `csv/<table>.csv` (`shared/csv.ts toCsv` with the formula guard); stored files
  copied under `files/` with their storage key as path; `manifest.json` (format version, generated-at, clinic name and
  slug, per-table counts, file count and bytes, files missing from storage) and `README.txt` in English and Arabic.
- **Excluded columns**: password hashes, second-factor secrets and recovery codes, sealed channel credentials, saved
  payment tokens, verification/invitation token hashes. **Excluded tables**: `platform_audit_logs`, `leads`,
  `revenue_movements`, `tenant_limit_overrides`, `tenant_feature_overrides` (operator-side records).
- **Included**: the clinic's own audit log, its subscription invoices and payments (its purchase records), support
  session history, usage.
- **Guard**: an architecture test lists every model with `organization_id` and fails unless it is classified as
  *exported* or *excluded* — a new table cannot be forgotten.
- **Files**: keys come from the columns that hold them (`documents.file_path`, `patients.photo_key`, `users.avatar`,
  `organizations.logo`; the same set as `config/db.ts storageKeysInUse()`), because neither driver lists by prefix.

## R3 — Download only by a signed-in Owner

- **Decision**: the notice links to the clinic app page (*Clinic data*); there a signed-in Owner presses *Download*,
  which asks `POST /tenant-exports/:id/download-link` for a single-use download URL valid 5 minutes; the browser then
  opens it (no bearer header needed). The export itself expires 24 hours after it is ready.
- **Rationale**: a browser download cannot carry the in-memory access token (026 session model), and fetching 2 GB into
  a blob is not viable; a short single-use URL minted for an authenticated Owner keeps the rule "only a signed-in Owner".

## R4 — Deletion executes as ordered deletes, keeping a tombstone

- **Decision**: a new organisation status `deleted` (enum-only migration first, as `20261020090000`). The daily
  lifecycle job runs each due, confirmed deletion inside `runAsOrganization` with the application client: remove stored
  files (keys from R2's columns plus export archives), then delete rows table by table in an explicit dependency order
  (children first), in batches, recording progress so a failed run resumes. Kept: the organisation row (renamed
  *Deleted clinic* / «عيادة محذوفة», contact fields and logo cleared, status `deleted`, slug reserved), users
  (anonymised: e-mail `deleted+<id>@deleted.invalid`, names and phone cleared, password removed, status inactive,
  sessions revoked) because `audit_logs.user_id` is RESTRICT, `audit_logs` themselves (immutable, §17), and the
  platform-side records (status and plan history, subscriptions and platform invoices — the operator's tax records —,
  usage, platform audit). Branches and roles are kept but emptied of personal data (they are small and referenced).
- **Rationale**: `audit_logs` and `platform_audit_logs` refuse UPDATE/DELETE (`20260921150000_audit_logs:42-51`,
  `20261012100100_platform_core:251-260`), and every FK to `organizations` is RESTRICT, so the organisation can never be
  removed; the existing `purgeOrganization` (multi-pass, errors swallowed) is meant for a seconds-old clinic and would
  hide partial failures. An explicit order with an architecture test (every model classified *deleted* / *kept*)
  makes the removal provable.
- **Status handling**: `deleted` refuses sign-in for everyone, every request, every job (`shared/tenant-status.ts`,
  `tenant-status.middleware.ts`, `auth.service.ts` sign-in/refresh/forgot/reset), and is skipped by every fan-out,
  including boot-time `provisionAllOrganizations`.

## R5 — Retention period and the Owner's confirmation (placeholder D10)

- **Decision**: `TENANT_RETENTION_DAYS` (default 90, min 30, max 3650) counted from `status_changed_at` of the
  cancellation; the console refuses an earlier date and shows the earliest. The Owner confirms in the clinic app by
  typing the slug and either having downloaded an export (a recorded download) or ticking *The clinic keeps its records
  elsewhere*.
- **Rationale**: no authoritative Saudi rule on medical-record retention was found online; the clinic stays responsible
  for its records, so the system ensures it has a copy before removal.

## R6 — Data-subject requests (PDPL)

- **Decision**: `data_subject_requests` with `due_at = received_at + 30 days`, one extension of 30 days with a reason;
  statuses received → in_progress → completed | refused (reason required); history in
  `data_subject_request_events`; reminders 7 days before due and daily flags when overdue (lifecycle job).
- **Rationale**: PDPL Implementing Regulations: respond within 30 days, extendable by 30 for unusual effort or multiple
  requests, with notice; SDAIA's 2026 draft would treat silence as rejection.

## R7 — Tenant addresses and hosts

- **Decision**: the existing unique `organizations.slug` (027) is the address name; the Owner edits it through
  `PUT /organization/address` (format `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$`, reserved words, once per 24 h); former
  names go to `organization_slug_history` (unique) so they are never reused and redirect. Hosts: `<slug>.<APP_BASE_DOMAIN>`
  when `TENANT_SUBDOMAINS=true`; the main `CLIENT_URL` host keeps working. Public branding read:
  `GET /api/public/tenant-host?host=` → `{ slug, name, name_ar, has_logo, redirect_to? }` and the logo at
  `GET /api/public/tenant-logo/:slug` (public data, cached).
- **Rationale**: SaaS architecture D9 — subdomains are routing and branding only; the token's organisation decides
  access.

## R8 — The host never grants access: hand-over

- **Decision**: the server reads the request's `Origin` on `POST /auth/login` (and on refresh); when it is a tenant host
  whose organisation differs from the user's, sign-in returns `{ handoff: { url } }` with **no** cookie: a 32-byte
  single-use code stored hashed in Redis for 60 seconds, bound to the target origin and user. The target page
  `/auth/handoff#code=` posts `POST /auth/handoff/redeem` (same-site guard, `X-Requested-With`); the code is consumed and
  the normal session is issued (cookie on that host). Second factor: the hand-over is only issued after a complete
  sign-in (challenge passed). Refresh on a tenant host with a session of another organisation answers 401
  `wrong_host` (defence in depth). Cookies stay host-only (no `Domain`), so each address has its own session.
- **Rationale**: one sign-in, no session ever on the wrong host, no shared cookie across subdomains (a compromised
  subdomain app cannot read another's cookie).

## R9 — Allowed origins

- **Decision**: `allowedOrigins()` becomes a predicate: the static list (`CLIENT_URL`, `CORS_ORIGINS`), any
  `https://<label>.<APP_BASE_DOMAIN>` origin whose label is a current slug (cached set, refreshed on slug changes, ≤ 60
  s), and every active custom domain (cached set). CORS and `requireSameSiteRequest` both use it.

## R10 — Custom domains and certificates

- **Decision**: `tenant_domains` (host unique, verification token, status pending | verified | active | disabled,
  failures, last check). Verification: DNS TXT `_clinic-verify.<host>` = token (`dns.promises.resolveTxt`), on demand
  and daily; three daily failures in a row → disabled + Owner notice. Certificates: Caddy `on_demand_tls` with `ask`
  pointing at an internal `GET /internal/tls-ask?domain=` (mounted only on the internal port path that Caddy reaches;
  the public site blocks `/internal/*`), answering 200 only for an active custom domain of a clinic allowed to sign in,
  or for `<slug>.<APP_BASE_DOMAIN>` of a non-deleted clinic; Caddy's global `interval`/`burst` limits issuance. A catch-all
  `https://` site serves the clinic app for on-demand hosts. Plans: a new tool module `org.custom_domains` decides
  eligibility (Enterprise placeholder plan gets it in the data step — D9).
- **Rationale**: Caddy's documentation requires an `ask` endpoint that rejects unknown domains and recommends rate
  limits; subdomains through the same mechanism avoid a wildcard certificate (which needs a DNS-provider plugin).

## R11 — Mail links per clinic

- **Decision**: `appUrlFor(organizationId)` → active custom domain, else subdomain (when enabled), else `CLIENT_URL`;
  used by forgot-password, console reset and set-password links, invitations. Sign-up verification keeps `CLIENT_URL`
  (no clinic yet). Gateway return URLs keep `CLIENT_URL` (registered with the gateway).

## R12 — Jobs and console

- **Decision**: queue `tenant-lifecycle` (added to `REGISTERED_QUEUES`): job `export` per export (jobId = export id,
  2 attempts) and the daily scheduler `platform:lifecycle` (`'40 1 * * *'`): due deletions, deletion reminders (30/7/1
  days, claimed once), export archive cleanup (7 days) and link expiry, data-subject request reminders and overdue
  flags, custom-domain re-checks; CLI `src/cli/lifecycle-tick.ts --at`. Console: a *Data* tab on the tenant page (export
  history and *Request export*, deletion schedule / cancel, domains with *Disable*) and a *Restore drills* card on
  *Health*. Platform permissions: `tenants:export`, `tenants:delete` (owner, step-up), `tenants:domains` (owner,
  step-up for disable), `health:drill` reused for recording drills.
  *(amended 2026-11-06, DOC-02: the export key as built is `tenants:data_export`, `server/src/config/platform-permissions.ts:55`.)*

## Sources

- PDPL response window and extension: [Clyde & Co](https://www.clydeco.com/zh/insights/2023/09/saudi-arabia-issues-implementing-regulations),
  [Clyde & Co — 2026 draft amendments](https://www.clydeco.com/zh/insights/2026/10/sdaia-publishes-draft-amendments-to-the-pdpl),
  [secureprivacy.ai](https://secureprivacy.ai/laws/saudi-arabia-dpl).
- On-demand TLS `ask` and rate limits: [Caddy — On-demand TLS](https://caddyserver.com/on-demand-tls),
  [Caddy community](https://caddy.community/t/serving-tens-of-thousands-of-domains-over-https-with-caddy/11179),
  [fivenines guide](https://fivenines.io/blog/caddy-tls-on-demand-complete-guide-to-dynamic-https-with-lets-encrypt/).
- Saudi medical-record retention: no authoritative source found — placeholder D10 kept.
