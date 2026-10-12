# Research: Platform Core (027)

Inputs: spec.md (decisions P1–P10, verified 2026-10-12), MVP v1.22 §25, constitution 1.3.0, and three read-only code
surveys of `server/` and `client/` (2026-10-12). Each item: **Decision · Rationale · Alternatives**. File references
are to the code as of `46e91cd`.

## Defects found by the survey (fixed in 027, tests first)

| # | Defect | Evidence | Fix (item) |
|---|---|---|---|
| D-1 | A WhatsApp **STOP** reply opts the phone number out in **every** organisation | `webhook.service.ts:242` → `consent.service.ts:142` `optOutByWhatsApp(e164)` → `consent.repository.ts:44-51` matches patients by phone with no organisation filter | R6 |
| D-2 | Delivery receipts are matched by `provider_message_id` across organisations | `message.repository.ts:280` `findWhatsAppByProviderId` | R6 |
| D-3 | Billing overdue runs for every organisation regardless of status | `billing.service.ts:29` `markOverdue(organization_id?)` over `repo.organizations()` | R4 |
| D-4 | Any Owner can create an orphan organisation | `organization.routes.ts` `POST /` (`organization:write`) | R10 |
| D-5 | `status` / `subscription_plan` writable by the clinic | `organization.constants.ts:11-16` | R4 |
| D-6 | `post-json.ts` follows redirects, no HTTPS / address check, no size cap | `shared/channels/post-json.ts:4-27` | R7 |

## R1 — Workspaces and the shared kit (`packages/ui`)

**Decision**: root `package.json` with npm workspaces `["client", "admin", "packages/*"]` (`landing` is added by 029);
one root `package-lock.json`; `server/` and `e2e/` stay standalone. New package `@clinic/ui` in `packages/ui/`, shipped
as **ESM TypeScript source** (no build step):

- `src/` ← every file of `client/src/components/ui/` (38 + `index.ts`), `utils/arabic.ts` (`foldSearchText`, needed by
  `ChipListInput`), and `styles/{tokens,fonts,base,effects}.css`; `fonts/cairo/` ← the four TTF files + `OFL.txt`.
- **Two outward imports are cut first**: `TimeField.tsx:6` reads `usePreference('time_format')` → a
  `UiPreferencesProvider` context in the kit (`timeFormat`, default `12h`) that the client feeds from its store;
  `ChipListInput.tsx:3` → imports `foldSearchText` from the kit's own `arabic.ts` (client `utils/arabic.ts` re-exports it).
- `react`, `react-dom`, `react-i18next`, `lucide-react` are **peerDependencies**; CI runs `npm ls react --all` and fails
  on more than one copy.
- **Shim, zero import churn**: `client/src/components/ui/index.ts` becomes `export * from '@clinic/ui'` plus one-line
  files for the 15 deep-imported modules (Toast, Modal, Toggle, TimeField, Table, StatCard, Select, popoverPosition,
  Pagination, Input, FilePicker, Button, Badge, Avatar, Card). The 271 import lines in ~109 files stay unchanged.
- Tailwind 4: each app's `index.css` adds `@source "../../packages/ui/src";` (a real path — automatic detection does
  not leave the app folder, and `node_modules` paths are unreliable). Vite: `optimizeDeps.exclude: ['@clinic/ui']`.
- Fonts: each app keeps serving `/fonts/cairo/*` from its `public/`; a `postinstall`-free copy step is avoided by a
  tiny `scripts/copy-ui-assets.mjs` run in `predev` / `prebuild` of each app (keeps `index.html` preloads and
  `fonts.test.ts` URLs unchanged).
- Kit translation keys (`common.close…`, `chip_list.*`, `combobox.*`, `stepbar.completed`, `ui.bar_chart.empty`,
  `ui.file_picker.*`) stay in each app's `translation.json`; `packages/ui/src/i18n-keys.ts` lists them and each app's
  locale test asserts they exist in `en` and `ar`.
- Tests: the 22 kit tests (`client/src/test/ui/`) and the tokens / fonts / gallery-export checks move to
  `packages/ui` (own `vitest.config.ts`, jsdom); the client keeps its design-system and architecture tests with
  exclusions pointed at the shim; `admin/` gets twins of the raw-tag, token, axios-only and locale-parity tests through
  a shared `packages/ui/test-kit/arch-checks.ts` (functions taking a root path).

**Rationale**: owner decision O2; one source of truth; the shim makes the move invisible to 109 files and keeps
review small. **Alternatives**: path alias into `client/src` (couples apps to client's tree — rejected by the owner);
codemod all 271 imports (churn for no gain); a built package with `dist/` (needs a build step and watch mode — not
needed for ESM source consumed by Vite).

## R2 — Three-host deployment

**Decision**:
- `client/Dockerfile` → `deploy/web.Dockerfile` with the **repository root** as build context: copy root
  `package.json` / lockfile and each workspace's `package.json`, `npm ci`, then `npm run build -w client` and
  `npm run build -w admin`; runtime `caddy:2-alpine` with `/srv/app` and `/srv/admin` (and `/srv/site` from 029). A root
  `.dockerignore` excludes `server/`, `e2e/`, every `node_modules`, `dist`, `.git`.
- `deploy/Caddyfile` gains one site block per host: `{$APP_ADDRESS}` (today's block, plus `respond /api/v1/platform/* 404`
  and the Meta Embedded Signup CSP sources — R6), `{$ADMIN_ADDRESS}` (root `/srv/admin`; `@denied not client_ip
  {$PLATFORM_ALLOWED_IPS}` → `respond 404`; proxy **only** `/api/v1/platform/*` and `/health/ready`; its own CSP
  without third-party sources). `SITE_ADDRESS` stays as an alias of `APP_ADDRESS` for one release.
- One `web` image, one deploy tag, one rollback (three images only pay off with a CDN for `landing/`).
- Cookies stay host-only (no `Domain=`): `clinic_rt` on `app.`, `clinic_prt` on `admin.` — no CORS needed, the 026
  same-origin model holds on each host.
- CI (`.github/workflows/ci.yml`): every job that ran `npm ci` in `client/` runs it at the root
  (`cache-dependency-path: package-lock.json`); builds and image steps use context `.` and the new Dockerfile; new
  `admin-test` job; a `single-react` step (`npm ls react`).
- E2E: Playwright reaches the console at `https://admin.localhost` (Chromium resolves `*.localhost` to loopback);
  `global-setup.ts` uses `127.0.0.1` for health checks (Node resolves `localhost` to `::1` first).
- Dev: `client` on 5173, `admin` on 5174, each proxying `/api` → `:5000` (same-origin cookies, as 026).

**Rationale**: deploy-research verdict "deploys easily" — the only friction is the root build context.
**Alternatives**: three images (more tags/rollbacks); path-based admin under `app./admin` (shares the origin and
cookies with the clinic app — rejected by O1 and the realm rule).

## R3 — Isolation by construction

**Decision**:
- Make `organization_id` **required** in `billing.repository.organizations`, `branch.repository.findMany/findById`,
  `patient.repository.findById`, `role.repository.findById`, `user.repository.findById`, and the 19 optional
  service parameters that feed them (billing, branch, organization, patient, role, service, user). Callers that
  legitimately act across organisations (jobs, platform, provisioning) call distinct, explicitly named functions
  (`...ForPlatform`, `forEachJobOrganization`) instead of omitting the argument.
- New architecture test `tests/architecture/tenant-scope.test.ts`: parses every `src/modules/**/*.repository.ts` with
  the TypeScript compiler API and fails on any exported function whose parameter named `organization_id` /
  `organizationId` is optional or defaulted, except functions in an explicit allow-list file
  (`tests/architecture/fixtures/platform-scope.ts`) whose names end in `ForPlatform` / `ForJob`.
- Override audit: every `?? actor.branch_id` / client `branch_id` already goes through `findBranchWithOrganization`,
  `branchInScope` or `branchOf` (survey §6); `provider.controller setSchedule` is checked and fixed if it does not.
- **FR-044 shape**: repositories receive the organisation explicitly (no global/session context); a new
  `shared/tenant-tx.ts` `withOrganization(orgId, fn)` wraps a callback in one `prisma.$transaction` and (from 028)
  issues `SELECT set_config('app.organization_id', $1, true)` — added now, unused by routes, with a test proving the
  setting is transaction-local (it disappears after commit on the same pooled connection).
- Two-organisation suite `tests/isolation/tenant-routes.test.ts`: a table of every route touched by 027 (organization,
  branch, patient, role, user, billing overdue, communication channels, webhook) with tenant B's token and tenant A's
  ids in path, query and body → 404 / empty / no row changed.

**Rationale**: constitution 1.3.0 VIII; AWS pooled-model guidance (RLS later needs transaction-scoped context).
**Alternatives**: a request-scoped organisation in AsyncLocalStorage read by repositories (hidden coupling; makes jobs
and platform calls error-prone); RLS now (moved to 028 by P1).

## R4 — Tenant status enforcement

**Decision**:
- Prisma enum `OrganizationStatus` gains `trialing`, `past_due`, `cancelled` (existing rows stay `active`).
- `shared/tenant-status.ts`: `statusOf(orgId)` cached through `shared/cache.ts` `remember(cacheKey(orgId,'status'),
  60s)`; `bustStatus(orgId)`; pure policy functions `canSignIn(status, isOwner)`, `canWrite(status)`,
  `canRunJobs(status)` (`trialing | active | past_due`), `bannerOf(status, isOwner)` — unit-tested as a table.
- **Sign-in**: `auth.service.completeLogin` (also covers dev quick-login) refuses `cancelled` non-Owners
  (403 `errors.organization_cancelled`). **Refresh**: the same check next to the `user.status` checks in
  `refreshSession`. **Every request**: new `middleware/tenant-status.middleware.ts` `enforceTenantStatus`, mounted in
  `authenticate` right after `setContextActor` (line ~51) so every clinic route gets it: for `suspended` /
  `cancelled`, any method other than GET/HEAD is refused with 403 `errors.organization_read_only` unless the route is in
  `READ_LIKE_WRITES` (`config/tenant-status.ts`: `POST /patients/search`, `POST /segments/preview`,
  `POST /segments/:id/export`, `POST /clinical-exports/cohort`, `POST /client-errors`, `POST /auth/logout`; changing one's own password is a
  change and is refused) — a routing test enumerates every POST/PUT/PATCH/DELETE route and asserts it is either refused
  or listed, so a new read-like POST cannot be forgotten. Forgot / reset password routes are public (no `authenticate`) and
  check `canSignIn` instead.
- **Login / refresh payload** gains `organization: { status, banner }`; the client shows `TenantStatusBanner` in the
  shell and, on a 403 `organization_read_only`, refetches the status (so a session follows a change within 60 s).
- **Cancel** revokes every non-Owner's sessions at once (`authService.revokeUser` per user, existing mechanism),
  cancels running campaigns (`campaignService.cancel` with reason `organization_cancelled`) and marks queued messages
  skipped.
- **Jobs**: the four `status: 'active'` filters (`communication.repository.findAutomatedOrganizations`,
  `findActiveOrganizations`, `campaign.repository.findOrganizationsWithWork`) become `status: { in:
  JOB_STATUSES }`; billing overdue iterates the same set (D-3); the message worker re-checks `canRunJobs` at send time
  and marks the message skipped `message.skip.organization_suspended` (D-4 of the spec edge cases: queued messages are
  never silently dropped); campaigns of a suspended organisation are not released (paused), resume on reactivate;
  incoming webhooks (receipts, opt-outs) are processed for every status.
- `ORGANIZATION_UPDATABLE_FIELDS` drops `status` and `subscription_plan`; `ORGANIZATION_CREATE_FIELDS` and
  `POST /organizations` are removed (the client never calls it).

**Rationale**: P2 / §25 P11–P14; the 60-second bound comes from the cache TTL plus the client refetch. **Alternatives**:
putting the status in the JWT (stale for 15 minutes); a separate middleware on each router (easy to forget — mounting
inside `authenticate` covers every clinic route by construction).

## R5 — Platform realm and second factor

**Decision**:
- New modules `server/src/modules/platform-auth/` and `server/src/modules/platform-admin/` (routes/controller/service/
  repository/validator/constants), mounted under `/api/v1/platform` **before** the clinic routers with their own chain:
  `requireAllowedAddress` → (login routes) or `authenticatePlatform` → `requirePlatformPermission(resource, action)`
  → validators → controller; `platformAudit` (R9) wraps the whole router.
- Tokens: HS256 with `PLATFORM_JWT_SECRET`, `aud: 'platform'`, `iss: 'clinic-platform'`, claims `{ sub, role, iat_ms,
  sid }`; clinic `authenticate` now verifies `aud` absent-or-`tenant` and the platform middleware requires
  `aud === 'platform'` — tests prove both refusals. Access 10 min; refresh token opaque, hashed in Redis
  `platform:refresh:<hash>` (8 h), rotated like the clinic side; idle key `platform:idle:<sid>` (15 min TTL, touched on
  every request) — a refresh after it expired is refused (`errors.platform_session_idle`).
- Cookie `clinic_prt`, host-only, `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/platform/auth` — `shared/cookies.ts`
  is parameterised (`name`, `path`) instead of its hard-coded constants. Same-site check: origin in `ADMIN_URL` and
  `X-Requested-With: clinic-admin`.
- **TOTP without a new dependency**: `shared/totp.ts` implements RFC 6238 (HMAC-SHA1, 6 digits, 30 s, ±1 step) with
  `node:crypto`, tested against the RFC 6238 Appendix B vectors; base32 secret (20 bytes); `otpauth://` URI for the QR,
  rendered in `admin/` with `qrcode-generator` (already used lazily by the client, 021). Replay: accept only a step
  `> totp_last_step`, updated with a conditional `UPDATE … WHERE totp_last_step < $step` (atomic).
- Recovery codes: ten 10-character base32 codes, each stored as `scrypt` (node:crypto, per-code salt) in a JSONB array
  with `used_at`; regenerating replaces the set.
- Attempts: Redis `platform:fail:<adminId>` shared by password, code and recovery code; 5 failures → lock 15 min,
  doubling per further lock (cap 24 h); per-address limits reuse `rateLimit({ bucket: 'platform-signin' … })`.
- Step-up: `POST /platform/auth/step-up` with a code sets `platform:stepup:<sid>` (TTL 300 s); `requireStepUp`
  middleware on the routes listed in §25 P5 (403 `errors.step_up_required` → the console shows the code prompt and
  retries).
- E-mails (recovery code used, factor changed/reset, password changed, invitation) through `shared/mailer.ts` with
  bilingual templates.
- Bootstrap CLI `src/cli/platform-bootstrap.ts` mirrors `cli/bootstrap.ts` (password file or hidden TTY prompt,
  `isWeakPassword`, refuses when any `platform_owner` row exists), writes a platform audit entry (`auth.bootstrap`, OS
  user and host in `changes`); `src/cli/platform-reset-factor.ts` for the single-owner case.

**Rationale**: P5, P8, NIST SP 800-63B-4 replay rule; avoiding an OTP dependency keeps the supply chain small (TOTP is
~40 lines and has published test vectors). **Alternatives**: `otpauth` / `otplib` packages (fine, but a dependency for
a few lines); storing step-up in the token (cannot be revoked; needs a re-issue).

## R6 — Per-tenant channels, Embedded Signup and webhook routing

**Decision**:
- New module `server/src/modules/channel/` owning `tenant_channel_settings` (repository is the only Prisma access).
- **Resolution at send time**: `driverFor(channel)` becomes `driverFor(channel, organizationId)` (async), called by
  `message.queue.processMessage` with `row.branch.organization_id` (already selected): setting `connected` → a driver
  built from the decrypted per-tenant config (the Meta and HTTP-SMS drivers already accept injected configs —
  `meta-whatsapp.ts:53`, `http-sms.ts:29`); `platform_default` → today's env driver; `not_connected` / `disabled` /
  `error` → `PermanentChannelError('message.fail.channel_not_connected')`. Test mode keeps the memory driver.
  `isChannelAvailable` and `GET /communication-settings` `channels` become per organisation.
- **E-mail**: platform SMTP transporter (env) with `from: "<clinic display name> <EMAIL_FROM>"` and `replyTo` from the
  setting; `Mail` gains `fromName` / `replyTo`. A manually entered tenant SMTP is supported by the same setting
  (operator, P4).
- **Embedded Signup** (clinic app, *Connect WhatsApp*): the client loads Meta's JavaScript SDK on demand
  (`https://connect.facebook.net/en_US/sdk.js`) with `META_APP_ID` and `config_id` from
  `GET /communication/channels` (only when the platform has them configured), runs `FB.login({ config_id,
  response_type: 'code', override_default_response_type: true, extras: { sessionInfoVersion: 3 } })`, and posts
  `{ code, waba_id, phone_number_id }` (from the `WA_EMBEDDED_SIGNUP` message event) to
  `POST /communication/channels/whatsapp/connect`. The server exchanges the code
  (`GET graph.facebook.com/<v>/oauth/access_token?client_id&client_secret&code`), subscribes the app
  (`POST /<waba_id>/subscribed_apps`), registers the number (`POST /<phone_number_id>/register` with a generated PIN
  kept encrypted), reads the display number, and stores everything encrypted. The app host's CSP gains
  `script-src https://connect.facebook.net`, `frame-src https://www.facebook.com https://web.facebook.com`,
  `connect-src https://www.facebook.com https://graph.facebook.com` — only on `app.`.
- **Webhooks**: `POST /webhooks/whatsapp` is verified with the platform app secrets (`META_APP_SECRET`, and the legacy
  `WHATSAPP_APP_SECRET` of the platform-default identity) over the raw body **before** parsing; numbers connected
  manually with their own Meta app post to `POST /webhooks/whatsapp/:endpointToken` (a random token per setting, so
  the secret is known before parsing — SAAS_ARCHITECTURE §10). Each `entry[].changes[].value` is routed by
  `metadata.phone_number_id` → setting → organisation; statuses are then matched by `provider_message_id` **within that
  organisation** (D-2); STOP replies opt out patients **of that organisation only** (D-1).
- **Shared platform number** (organisations on `platform_default` share one phone number id): statuses match by
  `provider_message_id` among messages sent through the platform identity (unique per send); a STOP to the shared
  number opts the patient out only in the organisation that most recently messaged that phone through the shared
  number (recorded on the message), never all.
- Webhook errors (signature failures, unknown numbers) go to a capped Redis list `platform:webhook-errors` (kind, phone
  number id, time — no payload) for the health page.
- **Fairness**: the global limiter `{max: 20, duration: 1000}` stays as the provider ceiling; BullMQ group-free
  fairness is done in `message.queue` by enqueueing with `priority` from a per-organisation counter
  (`messages:inflight:<org>` incremented on queue, decremented on finish; priority = min(inflight, 1000)) so a large
  campaign's later messages queue behind other organisations' first messages. Campaign releases already cap per
  organisation per minute.

**Rationale**: P3/P4 decisions as adjusted by Meta's Tech Provider model; D-1/D-2 are real cross-tenant writes/reads.
**Alternatives**: one webhook secret per clinic on the shared endpoint (impossible — the secret must be known before
parsing); BullMQ Pro groups (paid).

## R7 — Outbound requests (SSRF guard)

**Decision**: `shared/http-guard.ts` `safeRequest({ url, method, headers, body, timeoutMs = 10_000, maxBytes = 256 KiB })`
built on `node:https.request` with a custom `lookup` that resolves the host, rejects any address in loopback,
private (10/8, 172.16/12, 192.168/16), CGNAT 100.64/10, link-local 169.254/16 (metadata), 0/8, multicast, IPv6
`::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped forms, and pins the connection to the vetted address; `https:` only; no
redirect following (a 3xx is a provider error); body read up to `maxBytes`. `post-json.ts` uses it; URLs are also
validated when saved (`channel.validator`). Meta Graph calls use it with the fixed Graph host. Uses `net.BlockList`
(Node built-in) — no dependency.

**Rationale**: OWASP SSRF prevention; D-6. **Alternatives**: an egress proxy (infrastructure the pilot lacks).

## R8 — Envelope encryption

**Decision**: `shared/secret-box.ts`: `seal(plaintext, aad)` → `{ v: 1, kid, wdk, wiv, wtag, iv, tag, ct }` (base64):
random 32-byte data key; AES-256-GCM with a random 12-byte IV for the value; the data key wrapped with AES-256-GCM by
the master key `kid`; `aad` = `"<scope>:<ownerId>:<channel>:<field>"` used for both. `open(box, aad)`. Master keys
are read once at start-up from `PLATFORM_MASTER_KEY_FILE` (JSON `{ "keys": { "<kid>": "<base64 32 bytes>" } }`),
`PLATFORM_MASTER_KEY_ID` selects the key for new values; in development / test, when the file is absent, a fixed
development key is used and a warning logged (production refuses — `assertProductionSecretsAreSafe`). Start-up check:
every `kid` referenced by stored secrets exists. Rotation CLI `src/cli/rewrap-secrets.ts` re-wraps data keys under the
current key (values are not re-encrypted). Used for channel credentials, business tokens, the registration PIN and
platform administrators' TOTP secrets.

**Rationale**: P7 / OWASP Cryptographic Storage; data keys make rotation cheap. **Alternatives**: one key encrypting
values directly (rotation re-encrypts everything); a cloud KMS (not available provider-agnostically for the pilot —
the format allows it later).

## R9 — Platform audit log

**Decision**: table `platform_audit_logs` with the same immutable trigger pattern as
`20260921150000_audit_logs`; middleware `platformAudit` (on `res.finish`) records **every** platform request —
method + route pattern mapped to an action name by `platform-audit.registry.ts`, outcome from the status code,
`changes` from services that supply before/after through `res.locals.platformChanges` (never secrets: the registry
lists redacted fields). Writes go through the existing `audit` BullMQ queue with a new job name `platform` (same
retry semantics, non-blocking); refused sign-ins of unknown e-mails are recorded with no administrator id.
`audit_logs.impersonator_id` (nullable FK → `platform_admins`) and `user_id` becomes nullable with
`CHECK (user_id IS NOT NULL OR impersonator_id IS NOT NULL)` (CURRENT_STATE F12); support actions write a clinic audit
entry with `impersonator_id` = the administrator and `entity_id` = the affected user.

**Rationale**: §25 P29, §17 rule 8. **Alternatives**: one shared table with a realm column (mixes tenant and platform
access rules and screens).

## R10 — Provisioning (`provisionTenant`)

**Decision**: `modules/tenant/tenant.service.ts` `provisionTenant({ organization, branch, owner }, actor)` runs in one
`prisma.$transaction`: organisation (type, slug, country…), main branch, system roles (`provisionDefaultRoles`),
clinical catalogue (`seedOrganization`), communication defaults (`communicationService.seedOrganization`), services and
billing defaults (`seedBranchServices`), Owner user (unusable random password, status active, Owner role) — each seeder
gains an optional transaction-client parameter (repositories accept `db = prisma`). After commit: the set-password
link (`authService.sendSetPasswordLink(user)`, the reset-token flow without the per-address limit, organisation
language) and a platform audit entry. `scripts/seed.ts`, `cli/bootstrap.ts` and `provisionAllOrganizations` (boot,
insert-only) call the same seeders; `bootstrap.ts` and the console call `provisionTenant`. Slug: `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$`,
unique, generated by the console from the English name and editable before submit.

**Rationale**: §25 P15, FR-010 all-or-nothing. **Alternatives**: compensating deletes on failure (audit rows are
immutable, so partial creates cannot be fully undone).

## R11 — Usage metering

**Decision**: BullMQ scheduler `platform:usage` (`modules/usage/usage.queue.ts`, daily 01:10 UTC, also run on start-up
for any missing day up to 7 days back): for each organisation, one `INSERT … ON CONFLICT (organization_id, date) DO
UPDATE` with counts from one SQL query per metric family (users / active users from `users.last_login_at` ≥ now − 30 d;
providers; branches; patients; appointments dated that day; messages sent that day by channel; documents and
`SUM(documents.file_size)` for storage; logos and patient photos are small and not counted). Script
`scripts/usage-tick.ts --date <YYYY-MM-DD>` runs one day.

**Rationale**: §25 P26; idempotent upsert. **Alternatives**: counting live on every console request (slow at scale).

## R12 — Console screens, health and queues

**Decision**: `GET /platform/overview` and `/platform/tenants` read the latest `tenant_usage_daily` row per
organisation (LATERAL join) plus live counts of statuses; cached 60 s (`cacheKey('platform', …)`). Health reuses
`shared/health.ts checkReadiness`; queues via BullMQ `Queue.getJobCounts()` for every registered queue name
(`queueName()` list in `shared/queue.ts`); retry = `queue.getJobs(['failed'])` → `job.retry()` (capped 500 per call);
failed messages per clinic = `messages` with status `failed` in the last 24 h grouped by organisation; webhook errors
from R6's list; errors in the last hour = sum of Redis `platform:errors:<UTC minute>` counters that the error handler
increments on every 5xx (TTL 2 h, no request data). CSV export of the clinics list through `shared/csv.ts toCsv` (formula guard).

## R13 — Support tools

**Decision**: `modules/platform-support/`: staff search by e-mail (case-insensitive prefix, max 20, metadata only);
`reset-link` = `authService.sendResetLink(user, { bypassRateLimit: true })` (refactor of `forgotPassword`'s inner
part); `unlock` = delete `login:fail:<user>` and `login:lock:<user>`; `revoke-sessions` = `authService.revokeUser`.
Each requires `{ reason }` and writes both audit entries (R9).

## R14 — The `admin/` application

**Decision**: `admin/` (Vite 8 + React 19 + React Router 7 + Tailwind 4 + i18next, same versions as `client/`), port
5174, `VITE_API_URL=/api/v1/platform`. Structure: `src/api/client.ts` (axios — a copy of the client's with platform
values: channel `clinic-platform-auth`, lock `clinic-platform-refresh`, `X-Requested-With: clinic-admin`, refresh path
`/auth/refresh`, `ApiError` from the shared shape), `src/api/*.ts` helpers, `src/context/AuthContext.tsx` (states:
signed-out → password → factor set-up / code → signed-in; step-up prompt service), `src/layout/{AppShell,Sidebar,
TopHeader}.tsx` (re-implemented on the kit; navigation by platform role), pages `SignIn`, `FactorSetup`, `Overview`,
`Tenants`, `Tenant` (tabs), `TenantCreate`, `StaffSearch`, `Health`, `AuditLog`, `Admins`, `MyAccount`, `AcceptInvite`;
`public/locales/{en,ar}/translation.json` (+ the kit keys); tests (Vitest + RTL) + the shared architecture checks.
A `createApiClient` factory shared between client and admin is **not** extracted in 027 (the client's file is
340 lines of session logic tuned to the clinic realm; a copy with a parity test of the envelope handling is safer for
now).

## R15 — Client changes

**Decision**: `TenantStatusBanner` in `layout/AppShell.tsx` from the session's `organization.status`; a 403
`organization_read_only` triggers a status refetch (new `GET /auth/status`, any signed-in user, also polled every
60 s while a banner shows) and a toast;
`AdminCommunication` *Channel status* card reads `GET /communication/channels` (status, sender, connection) with
*Connect WhatsApp* / *Reconnect* (Owner, when Embedded Signup is configured) — `components/messages/channels.ts`
`MODE_VARIANTS` gains `connected / not_connected / error / disabled / platform_default`; the audit log page shows the
acting platform administrator when `impersonator` is present.

## R16 — Migrations

**Decision**: one migration `platform_core` (expand-only, `rollback-safe` comment for the enum additions):
1. `ALTER TYPE "OrganizationStatus" ADD VALUE 'trialing' | 'past_due' | 'cancelled'` (separate statements, outside a
   transaction block as Postgres requires — Prisma emits them in their own migration step `platform_core_enum`).
2. `organizations`: `type` enum default `dental_clinic`, `country` (from the main branch), `slug` (from the English
   name: lower-case, non-alphanumerics → `-`, trimmed, deduplicated with `-2`, `-3`…), then `NOT NULL` + unique.
3. New tables: `organization_status_changes`, `platform_admins`, `platform_audit_logs` (+ immutable trigger),
   `tenant_channel_settings`, `tenant_usage_daily`.
4. `audit_logs`: `impersonator_id` nullable FK, `user_id` nullable, the CHECK, index.
5. Data step: every existing organisation gets `tenant_channel_settings` rows per channel with status
   `platform_default` when the env provider is configured, else `not_connected` (so today's single clinic keeps
   sending exactly as before).
The migration-safety check (026 `check-migration-safety.mjs`) passes: no drop, no rename, no type change.

## R17 — Environment and configuration

`config/env.ts` adds `ADMIN_URL`, `PLATFORM_JWT_SECRET` (≥ 32 chars, ≠ `JWT_SECRET`), `PLATFORM_ALLOWED_IPS` (parsed
with `net.BlockList`; space-separated so the same value feeds Caddy `client_ip`, commas accepted; `/0`, `/1` refused;
required in production), `PLATFORM_MASTER_KEY_FILE`, `PLATFORM_MASTER_KEY_ID`,
`META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_GRAPH_VERSION` (default `v21.0`);
`assertProductionSecretsAreSafe` refuses production without the platform secret, allowed addresses and master key.
`deploy/env.production.example` and `deploy/compose.yaml` (secret file mount, `ADMIN_ADDRESS`) are updated; the
runbook (`docs/operations/deployment.md`) gains the platform bootstrap, allowed-address lock-out recovery and key
rotation.

## R18 — Performance and scale

At pilot scale (≤ 50 organisations, < 20 administrators) every console read is a single indexed query; the status
check adds one Redis GET per clinic request (cached 60 s). Budgets: platform reads p95 < 300 ms; the clinic request
overhead of the status check < 2 ms p95 (measured with 026's `perf-timing.ts`).

## R19 — What is deliberately not done

Row-level security, passkeys, plans/limits/entitlements, impersonation sessions, announcements (028); public routes
(029); tenant export / deletion, domains (031). Tenant-aware mail links (R11 of the roadmap) stay `CLIENT_URL` until
031 introduces tenant domains.

## R20 — Sources

AWS prescriptive guidance (PostgreSQL pool model, RLS); Microsoft multitenant tenant life cycle; Meta developer docs
(Embedded Signup for Tech Providers, access tokens, webhooks); OWASP cheat sheets (MFA, Cryptographic Storage, Secrets
Management, SSRF Prevention); NIST SP 800-63B-4; CISA phishing-resistant MFA fact sheet; NCSC zero-trust; Express
"behind proxies"; GHSA-jqcg-44mw-7w3h; CWE-214; npm workspaces / `npm ci` docs; Caddy matchers; Vite dependency
optimisation; Tailwind discussions #19118 / #19314; PDPL transfer regulation (amended 2024).
