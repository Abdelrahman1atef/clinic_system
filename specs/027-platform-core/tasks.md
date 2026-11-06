---
description: "Task list for 027 platform core"
---

# Tasks: Platform Core

**Input**: `specs/027-platform-core/` — plan.md, spec.md (decisions P1–P10 verified 2026-10-12), research.md (R1–R20,
defects D-1…D-6), data-model.md, contracts/{platform-api,platform-matrix,clinic-api-changes,ui}.md, quickstart.md.
MVP **v1.22** (`4d48980`), constitution **1.3.1** (analysis PATCH).

**Tests**: required (constitution IX, 1.3.0); write each story's tests first and see them fail.

**Constraints**:
- One server Jest process at a time: full run `cd server; npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB
  --forceExit`; single files with `npx jest <path>`. Never run server and client suites together. Client suite in 4
  shards (`npx vitest run --shard=n/4 --maxWorkers=2`).
- Every string in `en` + `ar` in the same commit (server `src/config/locales`, `client/public/locales`,
  `admin/public/locales`); kit components and tokens only; logical utilities.
- Every new clinic route is added to `CONTRACT` (`server/tests/architecture/auth-matrix.test.ts`) and `ROUTES`
  (`server/tests/rbac/matrix.test.ts`); every platform route to `PLATFORM_ROUTES` (`server/tests/platform/matrix.test.ts`)
  in the task that creates it.
- Prisma only in `*.repository.ts` and `config/`; validators with `.withMessage()` keys on every write; responses
  through `utils/response.ts`.
- Migrations follow `20261009120000_pilot_readiness`; create with `npm run prisma:migrate -- --name <name>`; never
  `db push`; expand-only (026 migration-safety check).
- Stage files by name; never stage untracked owner files.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Record the baseline: run the full server suite, the client suite (4 shards), both lints and builds on
  `027-platform-core` before any change; note counts in the scratchpad (expected green as at the 026 merge).
- [X] T002 Create the root `package.json` (`"private": true`, `"workspaces": ["client", "admin", "packages/*"]`,
  `"engines": { "node": ">=24 <25" }`, scripts `test:ui`, `test:client`, `test:admin`, `lint:web`), run `npm install` at
  the root to produce `package-lock.json`, delete `client/package-lock.json`; `server/` and `e2e/` keep their own
  lockfiles (research R1).
- [X] T003 [P] Add root `.dockerignore` excluding `server/`, `e2e/`, `**/node_modules`, `**/dist`, `.git`, `specs/`,
  `docs/`, `ClinicHub-Front/`, `dental-chart/`, `Fonts/` (research R2).
- [X] T004 [P] Add env variables to `server/src/config/env.ts`: `ADMIN_URL` (required in production), `PLATFORM_JWT_SECRET`
  (≥ 32 chars, ≠ `JWT_SECRET`), `PLATFORM_ALLOWED_IPS` (parsed later by `shared/ip-allowlist.ts`), `PLATFORM_MASTER_KEY_FILE`,
  `PLATFORM_MASTER_KEY_ID`, `PLATFORM_OWNER_PASSWORD_FILE`, `META_APP_ID`, `META_APP_SECRET`,
  `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_GRAPH_VERSION` (default `v21.0`), `APP_ADDRESS`/`ADMIN_ADDRESS` (deploy only);
  extend `assertProductionSecretsAreSafe` to refuse production without the platform secret, allowed addresses and master
  key; mirror in `server/.env.example`, `deploy/env.production.example`; test in `server/tests/config/env.test.ts`.

---

## Phase 2: Foundational (blocks every story)

- [X] T005 Prisma schema `server/prisma/schema.prisma`: `OrganizationStatus` gains `trialing`, `past_due`, `cancelled`;
  new enums `OrganizationType` (`dental_clinic`, `clinic`, `medical_center`, `hospital`, `group`), `PlatformRole`
  (`platform_owner`, `platform_support`, `platform_finance`, `platform_viewer`), `PlatformAdminStatus` (`invited`,
  `pending_factor`, `active`, `deactivated`), `ChannelStatus` (`not_connected`, `connected`, `error`, `disabled`,
  `platform_default`), `ChannelConnection` (`embedded_signup`, `manual`), `PlatformAuditOutcome` (`success`, `refused`,
  `failed`); `Organization` + `type` (default `dental_clinic`), `slug` VarChar(40) unique, `country` VarChar(2),
  `status_changed_at`; new models `OrganizationStatusChange`, `PlatformAdmin`, `PlatformAuditLog`, `TenantChannelSetting`,
  `TenantUsageDaily` exactly as in data-model.md (e.g. `reason` VarChar(500) required; `whatsapp_phone_number_id`
  VarChar(40) unique where not null; `endpoint_token` VarChar(64) unique; `TenantUsageDaily` unique
  `(organization_id, date)`); `AuditLog.user_id` nullable + `impersonator_id` UUID? FK → `platform_admins`.
- [X] T006 Migration `<ts>_platform_core_enum`: the three `ALTER TYPE "OrganizationStatus" ADD VALUE` statements with a
  `-- rollback-safe: enum values added, none removed` comment (research R16).
- [X] T007 Migration `<ts>_platform_core`: tables, indexes of MVP §19 v1.22, data step — slug from `name`
  (lower-case, non-alphanumerics → `-`, trimmed, deduplicated `-2`, `-3`…, then NOT NULL + unique), `country` from the
  main branch (default `SA`), `type` default; `platform_audit_logs_immutable()` trigger copied from
  `20260921150000_audit_logs`; `audit_logs` `CHECK (user_id IS NOT NULL OR impersonator_id IS NOT NULL)` and partial index
  `(impersonator_id)`; per organisation one `tenant_channel_settings` row per channel with `status = 'not_connected'`
  (whether the env provider is configured is not knowable in SQL — T008 promotes at boot); test replay in `server/tests/migrations/platform-core.test.ts` (slugs unique, countries filled,
  trigger refuses UPDATE/DELETE, CHECK enforced).
- [X] T008 Boot step in `server/src/modules/channel/channel.service.ts` `promoteEnvChannels()` called from
  `provisionAllOrganizations`: for organisations whose setting is `not_connected` with `updated_by IS NULL` (never changed), set
  `platform_default` when the env provider for that channel is not `none` — so today's clinic keeps sending exactly as
  before; insert-only semantics; test in `server/tests/channels/promote.test.ts`.
- [X] T009 [P] `server/src/shared/secret-box.ts`: `seal(plaintext, aad)` / `open(box, aad)` with AES-256-GCM, random
  32-byte data key wrapped by the master key (`{ v:1, kid, wdk, wiv, wtag, iv, tag, ct }`), keys loaded once from
  `PLATFORM_MASTER_KEY_FILE` (JSON `{ "keys": { "<kid>": "<base64 32 bytes>" } }`), development fallback key with a
  warning, `assertKeysResolvable(kids)`; tests `server/tests/shared/secret-box.test.ts` (round trip, wrong AAD fails,
  unknown kid fails, tamper fails, rotation re-wrap) (research R8).
- [X] T010 [P] `server/src/shared/http-guard.ts` `safeRequest({ url, method, headers, body, timeoutMs = 10_000,
  maxBytes = 262_144 })` on `node:https.request` with a vetted `lookup` (refuse loopback, private, CGNAT, link-local,
  0/8, multicast, `::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped), `https:` only, no redirects, size cap; tests
  `server/tests/shared/http-guard.test.ts` (each refused range, redirect not followed, oversize body) (research R7).
- [X] T011 [P] `server/src/shared/ip-allowlist.ts`: parse `PLATFORM_ALLOWED_IPS` (space-separated — the same value feeds
  Caddy `client_ip`; commas also accepted) into `net.BlockList` (IPv4/IPv6 addresses and CIDR; `/0` and `/1` refused at
  start-up); `isAllowed(ip)`; tests `server/tests/shared/ip-allowlist.test.ts`.
- [X] T012 [P] `server/src/shared/totp.ts`: RFC 6238 (HMAC-SHA1, 6 digits, 30 s, ±1 step), base32 secret (20 bytes),
  `otpauthUri(email, secret)`, `verify(secret, code, lastStep) → step | null`; tests against RFC 6238 Appendix B vectors
  in `server/tests/shared/totp.test.ts` (research R5).
- [X] T013 [P] `server/src/shared/tenant-status.ts`: `statusOf(orgId)` via `remember(cacheKey(orgId, 'status'), 60s)`,
  `bustStatus(orgId)`, pure `canSignIn(status, isOwner)`, `canWrite(status)`, `canRunJobs(status)` (`trialing | active |
  past_due`), `bannerOf(status, isOwner)`, `JOB_STATUSES`; table test `server/tests/tenant-status/policy.test.ts` covering
  every status × owner/non-owner (MVP §25 P11).
- [X] T014 [P] `server/src/shared/tenant-tx.ts` `withOrganization(orgId, fn)` (one `$transaction`, prepared for
  `set_config('app.organization_id', $1, true)`); test `server/tests/tenancy/tenant-tx.test.ts` proving a
  transaction-local setting is gone after commit on the same connection (FR-044).
- [X] T015 [P] Parameterise `server/src/shared/cookies.ts` (`setSessionCookie({ name, path })`, defaults unchanged for
  `clinic_rt` / `/api/v1/auth`); existing cookie tests stay green.
- [X] T016 Server locales `server/src/config/locales/{en,ar}/translation.json`: every error key of
  `contracts/platform-api.md` and `contracts/clinic-api-changes.md` (`errors.organization_read_only`,
  `errors.organization_cancelled`, `errors.platform_unauthorized`, `errors.platform_forbidden`, `errors.step_up_required`,
  `errors.code_invalid`, `errors.code_already_used`, `errors.account_locked`, `errors.platform_session_idle`,
  `errors.last_platform_owner`, `errors.cannot_reset_own_factor`, `errors.slug_taken`, `errors.owner_email_taken`,
  `errors.status_transition_invalid`, `errors.channel_url_not_allowed`, `errors.channel_verify_failed`,
  `errors.phone_number_id_taken`, `errors.channel_connect_failed`), message reasons
  `message.skip.organization_suspended`, `message.fail.channel_not_connected`, and the platform e-mail templates
  (invitation, recovery code used, factor changed/reset, password changed, owner set-password).

**Checkpoint**: migrations applied on a fresh test DB; shared helpers tested; full server suite still green.

---

## Phase 3: User Story 1 — A clinic only ever sees its own data (P1) 🎯 MVP

**Goal**: isolation by construction (FR-001–FR-004, FR-044). **Independent test**: two organisations; B's token with A's
ids → not found everywhere; an optional organisation parameter fails the build.

### Tests (write first)

- [X] T017 [P] [US1] `server/tests/architecture/tenant-scope.test.ts`: TypeScript compiler API over
  `src/modules/**/*.repository.ts`; fail on an exported function whose `organization_id` / `organizationId` parameter is
  optional or defaulted, except names listed in `tests/architecture/fixtures/platform-scope.ts` ending in `ForPlatform`
  / `ForJob` (research R3). Fails today on the 6 known functions.
- [X] T018 [P] [US1] `server/tests/webhooks/tenant-routing.test.ts` (D-1, D-2): two organisations with patients sharing
  one phone and messages with distinct `provider_message_id`s; a STOP from that phone to A's number opts out only A's
  patient; a status for A's message changes nothing of B. Fails today.
- [X] T019 [P] [US1] `server/tests/isolation/tenant-routes.test.ts`: table of routes touched by 027 (organization,
  branch, patient, role, user, provider schedule, communication channels) with B's token and A's ids in path, query and
  body → 404 / empty / unchanged rows; billing overdue run limited per organisation.

### Server

- [X] T020 [US1] Make `organization_id` required in `billing.repository.organizations` (rename the cross-organisation
  variant `organizationsForJob`), `branch.repository.findMany/findById`, `patient.repository.findById`,
  `role.repository.findById`, `user.repository.findById`, and the optional service parameters in
  `server/src/modules/{billing,branch,organization,patient,role,service,user}/*.service.ts`; update callers; T017 passes.
- [X] T021 [US1] Verify `provider.controller.setSchedule` resolves the branch with the caller's organisation
  (`branchService.getBranch(branch_id, organization_id)`); fix if not, in `server/src/modules/provider/provider.service.ts`.
- [X] T022 [US1] Scope WhatsApp opt-out and receipt matching per organisation: `consent.repository.findPatientsByWhatsApp(e164,
  organizationIds)`, `consent.service.optOutByWhatsApp(phone, organizationIds)`,
  `message.repository.findWhatsAppByProviderId(id, organizationId)`; `webhook.service` passes the organisation resolved
  from the entry (temporary single-organisation resolution via the env phone number id until US7 routing lands);
  T018 passes.
- [X] T023 [US1] Billing overdue (`billing.service.markOverdue`) iterates `organizationsForJob(JOB_STATUSES)` and
  passes the organisation to every read and write (D-3).

**Checkpoint**: T017–T019 green; full server suite green.

---

## Phase 4: User Story 2 — One design system for every app (P1)

**Goal**: `packages/ui` used by `client/` with zero import churn; checks reusable by `admin/` (FR-040, FR-041).
**Independent test**: client suite, build budget and design checks unchanged; one React copy.

### Tests (write first)

- [X] T024 [P] [US2] `packages/ui/test-kit/arch-checks.ts`: `checkNoRawTags(root)`, `checkTokensOnly(root)`,
  `checkAxiosOnlyInApiClient(root, apiClientPath)`, `checkLocaleParity(localesDir)`, `checkKitKeys(localesDir)` (keys from
  `packages/ui/src/i18n-keys.ts`) — extracted from `client/src/test/{design-system,tokens,architecture,locales}.test.ts`;
  the client tests call them with the client root.

### Package

- [X] T025 [US2] Create `packages/ui/` (`package.json` name `@clinic/ui`, `"type": "module"`, `"exports"` for `.`,
  `./arabic`, `./styles/index.css`, `./test-kit`; peerDependencies `react`, `react-dom`, `react-i18next`, `lucide-react`;
  `tsconfig.json`; `vitest.config.ts` jsdom); `git mv` every file of `client/src/components/ui/` to `packages/ui/src/`,
  `client/src/styles/{tokens,fonts,base,effects}.css` to `packages/ui/styles/`, `client/public/fonts/cairo/*` to
  `packages/ui/fonts/cairo/`, `client/src/utils/arabic.ts` to `packages/ui/src/arabic.ts`.
- [X] T026 [US2] Cut the two outward imports: `packages/ui/src/UiPreferencesProvider.tsx` (context `{ timeFormat:
  '12h' | '24h' }`, default `12h`) used by `TimeField.tsx` instead of `usePreference`; `ChipListInput.tsx` imports
  `./arabic`; `client/src/utils/arabic.ts` re-exports from `@clinic/ui/arabic`; the client wraps `App` in
  `UiPreferencesProvider` fed by `usePreference('time_format')` (`client/src/App.tsx`).
- [X] T027 [US2] `packages/ui/src/i18n-keys.ts` listing the kit's keys (`common.close`, `common.dismiss`,
  `common.first_page`, `common.last_page`, `common.next`, `common.previous`, `common.page_of`, `common.hour`,
  `common.minute`, `common.period`, `common.am`, `common.pm`, `common.required_field`, `chip_list.*`, `combobox.*`,
  `stepbar.completed`, `ui.bar_chart.empty`, `ui.file_picker.*`).
- [X] T028 [US2] `packages/ui/styles/index.css` (`@import "tailwindcss"; @source "../src";` + the four style files);
  `packages/ui/scripts/copy-ui-assets.mjs <app-public-dir>` copying `fonts/cairo/*` (idempotent).
- [X] T029 [US2] Shim: `client/src/components/ui/index.ts` → `export * from '@clinic/ui'`; one-line re-export files for
  Toast, Modal, Toggle, TimeField, Table, StatCard, Select, popoverPosition, Pagination, Input, FilePicker, Button,
  Badge, Avatar, Card; `client/src/index.css` imports `@clinic/ui/styles/index.css` and adds
  `@source "../../packages/ui/src";`; `client/vite.config.ts` `optimizeDeps.exclude: ['@clinic/ui']`;
  `client/package.json` depends on `"@clinic/ui": "*"` and runs `copy-ui-assets` in `predev` / `prebuild`;
  `client/.gitignore` ignores the copied `public/fonts/cairo/`.
- [X] T030 [US2] Move the 22 kit tests `client/src/test/ui/*` and the tokens / fonts / gallery-export checks to
  `packages/ui/test/`; repoint the client's design-system and architecture tests at the shim (exclusions for
  `components/ui/` stay valid); `client/src/test/setup.ts` unchanged.
- [X] T031 [US2] CI and images: `.github/workflows/ci.yml` — every client job runs `npm ci` at the root with
  `cache-dependency-path: package-lock.json`, `npm test -w packages/ui`, `npm run lint:web`; a `single-react` step
  (`npm ls react --all` fails on two versions); `deploy/web.Dockerfile` (root context, `npm ci`, `npm run build -w client`,
  Caddy runtime with `/srv/app`); `deploy/compose.yaml` and `deploy/compose.e2e.yaml` `web.build` → `context: ..`, `dockerfile: deploy/web.Dockerfile`;
  delete `client/Dockerfile`; `client/scripts/check-bundle-size.mjs` unchanged.
- [X] T032 [US2] Verify: client full suite (4 shards), `npm run build:check -w client` within 267 kB, `npm test -w
  packages/ui`, `npm ls react --all` → one copy; screenshots of the gallery in en/ar unchanged.

**Checkpoint**: clinic app identical; kit lives in `packages/ui`.

---

## Phase 5: User Story 3 — The operator signs in safely to a separate console (P1)

**Goal**: platform realm (FR-020–FR-026). **Independent test**: bootstrap owner, sign in with code, add an operator;
cross-realm calls refused; allowed addresses enforced.

### Tests (write first)

- [X] T033 [P] [US3] `server/tests/platform/auth.test.ts`: password → challenge; factor set-up (QR, 10 recovery codes);
  verify; replay refused (`code_already_used`); ±1 step accepted; recovery code single use + e-mail; shared failure
  counter → lock 15 min then doubling; idle refresh refused after 15 min (fake clock); step-up valid 5 min; cookie
  `clinic_prt` host-only `Path=/api/v1/platform/auth`.
- [X] T034 [P] [US3] `server/tests/platform/realms.test.ts`: clinic token on every platform route → 401; platform token on
  a sample of clinic routes → 401; `aud` checks both ways.
- [X] T035 [P] [US3] `server/tests/platform/allowed-address.test.ts`: request from an address outside the list → plain 404
  and a log line; list required in production (`env` test).
- [X] T036 [P] [US3] `server/tests/platform/matrix.test.ts`: `PLATFORM_ROUTES` × 4 roles replayed against
  `contracts/platform-matrix.md` (`403 errors.platform_forbidden`).
- [X] T037 [P] [US3] `server/tests/cli/platform-bootstrap.test.ts`: password from file only (argv refused), weak password
  refused, second run refused when any `platform_owner` exists, account `pending_factor`, platform audit entry
  `auth.bootstrap`.
- [X] T038 [P] [US3] `server/tests/platform/admins.test.ts`: invite → accept-invite → factor set-up; role change;
  deactivate; last active owner protected (409 `errors.last_platform_owner`); reset-factor by another owner only (409
  `errors.cannot_reset_own_factor`); `PlatformAdminStatus` transitions of data-model.md.

### Server

- [X] T039 [US3] `server/src/config/platform-permissions.ts` `PLATFORM_PERMISSION_MATRIX` (contracts/platform-matrix.md).
- [X] T040 [US3] Middleware: `allowed-address.middleware.ts` (`requireAllowedAddress`, uses `clientIp` from the trusted
  proxy), `platform-auth.middleware.ts` (`authenticatePlatform`: HS256 `PLATFORM_JWT_SECRET`, `aud === 'platform'`,
  revoked/idle checks), `platform-role.middleware.ts` (`requirePlatformPermission`), `step-up.middleware.ts`
  (`requireStepUp`, Redis `platform:stepup:<sid>` TTL 300); clinic `auth.middleware.ts` refuses tokens whose `aud` is
  `platform`.
- [X] T041 [US3] `server/src/modules/platform-auth/*` (routes, controller, service, repository, validator, constants):
  login, factor setup/confirm/verify, refresh (rotated opaque token in Redis `platform:refresh:<hash>`, 8 h; idle key
  15 min), logout, step-up, me, change-password, recovery-codes, accept-invite; recovery codes scrypt-hashed; TOTP secret
  sealed with AAD `platform-admin:<id>:totp:secret`; atomic `totp_last_step` update; same-site check with `ADMIN_URL` and
  `X-Requested-With: clinic-admin`; e-mails through `shared/mailer.ts`.
- [X] T042 [US3] `server/src/modules/platform-admin/*`: list, invite (single-use 60-min token), update role/status with the
  last-owner guard, reset-factor (another owner; clears `totp_secret`, `totp_last_step`, recovery codes → `pending_factor`).
- [X] T043 [US3] Mount `/api/v1/platform` in `server/src/app.ts` before the clinic routers: `requireAllowedAddress` on the
  whole router; per-route chain `authenticatePlatform → requirePlatformPermission → validators → controller`; webhooks
  and the clinic chain unchanged.
- [X] T044 [US3] CLIs `server/src/cli/platform-bootstrap.ts` and `server/src/cli/platform-reset-factor.ts` (mirror
  `cli/bootstrap.ts`: `PLATFORM_OWNER_PASSWORD_FILE` or hidden TTY prompt, `isWeakPassword`, refuse when any owner
  exists, platform audit entry with OS user and host); `scripts/` tsx wrappers.

### Admin app (scaffold + sign-in)

- [X] T045 [US3] Create `admin/` (Vite 8, React 19, React Router 7, Tailwind 4, i18next, axios, `qrcode-generator`,
  `@clinic/ui`): `package.json` (port 5174, `predev`/`prebuild` copy-ui-assets, `build:check`), `vite.config.ts` (proxy
  `/api` → `:5000`, `optimizeDeps.exclude`), `index.html` (Cairo preloads), `src/main.tsx`, `src/index.css` (`@import
  "@clinic/ui/styles/index.css"; @source "../../packages/ui/src";`), `src/i18n.ts`, `public/locales/{en,ar}/translation.json`
  (with the kit keys), `vitest.config.ts`, `tsconfig*.json`, `.oxlintrc` like the client.
- [X] T046 [US3] `admin/src/test/architecture.test.ts` calling `@clinic/ui/test-kit` checks (raw tags, tokens only, axios
  only in `src/api/client.ts`, locale parity, kit keys present).
- [X] T047 [US3] `admin/src/api/client.ts` (copy of the clinic client with platform values: `VITE_API_URL=/api/v1/platform`,
  channel `clinic-platform-auth`, lock `clinic-platform-refresh`, `X-Requested-With: clinic-admin`, refresh `/auth/refresh`,
  403 `step_up_required` → step-up service), `admin/src/api/auth.ts`, `admin/src/context/AuthContext.tsx` (signed-out →
  code / factor set-up → signed-in; silent refresh on load), `admin/src/components/StepUpDialog.tsx` (one code field,
  resumes the action).
- [X] T048 [US3] Pages `admin/src/pages/{SignIn,FactorSetup,AcceptInvite,MyAccount,Admins}.tsx` and the shell
  `admin/src/layout/{AppShell,Sidebar,TopHeader}.tsx` (navigation filtered by role, language toggle, sign out) per
  contracts/ui.md; QR via lazy `qrcode-generator`; recovery codes copy/download; tests
  `admin/src/test/{SignIn,FactorSetup,Admins}.test.tsx`.
- [X] T049 [US3] Deploy: `deploy/web.Dockerfile` also builds `admin` into `/srv/admin`; `deploy/Caddyfile` adds the
  `{$ADMIN_ADDRESS}` site (`@denied not client_ip {$PLATFORM_ALLOWED_IPS}` → `respond 404`; proxy only
  `/api/v1/platform/*` and `/health/ready`; CSP without third-party sources) and `respond /api/v1/platform/* 404` on the
  app host; `deploy/compose.yaml` passes `ADMIN_ADDRESS`, `PLATFORM_ALLOWED_IPS` and mounts the master-key secret file;
  CI `admin-test` job (`npm test -w admin`, `npm run build -w admin`).

**Checkpoint**: owner bootstraps, signs in with a code, invites an operator; T033–T038 green.

---

## Phase 6: User Story 4 — Every operator action is recorded (P1)

**Goal**: FR-037–FR-039, §17 rule 8. **Independent test**: a read and an action appear with actor, role, reason, address;
DB refuses edits.

### Tests (write first)

- [X] T050 [P] [US4] `server/tests/platform/audit.test.ts`: every route in `PLATFORM_ROUTES` (success and refused) writes
  exactly one `platform_audit_logs` row with the right action, outcome, organisation, IP, user agent; changes never contain
  secrets or passwords; UPDATE/DELETE refused by the trigger; support entries filter for support role; export recorded.
- [X] T051 [P] [US4] `server/tests/audit/impersonator.test.ts`: a clinic audit entry with `impersonator_id` and no
  `user_id` is accepted; one with neither is refused (CHECK); `GET /audit-logs` returns `impersonator: { id, name }`.

### Server

- [X] T052 [US4] `server/src/modules/platform-audit/*` (registry mapping method + route pattern → action name and
  redacted fields, repository, service, routes `GET /platform/audit-logs` with filters and CSV export (step-up));
  `middleware/platform-audit.middleware.ts` on `res.finish` → job `platform` on the existing `audit` queue
  (`audit.queue.ts` worker handles both job names).
- [X] T053 [US4] Clinic audit: `audit.service`/`audit.repository` accept `impersonator_id`; `GET /audit-logs*` include
  `impersonator`; `client/src/pages/AdminAuditLog.tsx` shows "by <platform admin> (support)" when present
  (+ en/ar keys); test in `client/src/test/pages/AdminAuditLog.test.tsx`.
- [X] T054 [US4] `admin/src/pages/AuditLog.tsx` (filters operator / clinic / action / outcome / dates, table, *Export* for
  owners) + `admin/src/api/audit.ts`; test `admin/src/test/AuditLog.test.tsx`.

**Checkpoint**: T050–T051 green.

---

## Phase 7: User Story 5 — The operator sees every clinic (P1)

**Goal**: overview, clinics list, clinic page, usage (FR-027–FR-031, FR-035–FR-036). **Independent test**: numbers match;
no patient data in any platform answer.

### Tests (write first)

- [X] T055 [P] [US5] `server/tests/platform/tenants-read.test.ts`: overview counts by status / created 7 & 30 d / messages
  today; list search (Arabic and English name, slug, Owner e-mail), filters, paging; CSV export with formula guard;
  detail, staff (metadata only), branches, usage range ≤ 366 days, status history.
- [X] T056 [P] [US5] `server/tests/platform/no-patient-data.test.ts`: call every platform GET with seeded clinical data and
  assert no key or value from a patient / clinical field list (names of patients, national ids, phones of patients,
  notes, diagnoses, document names, message bodies) appears (FR-031, SC-004).
- [X] T057 [P] [US5] `server/tests/usage/usage.test.ts`: one row per organisation per date, rerun idempotent, missing day
  filled on start-up (≤ 7 days), storage = `SUM(documents.file_size)`, active users from `last_login_at` ≥ now − 30 d.

### Server

- [X] T058 [US5] `server/src/modules/usage/*` (repository with one query per metric family, `INSERT … ON CONFLICT DO
  UPDATE`, `usage.queue.ts` scheduler `platform:usage` daily 01:10 UTC + start-up catch-up), started from `server.ts`;
  `server/scripts/usage-tick.ts --date <YYYY-MM-DD>`.
- [X] T059 [US5] Errors counter: `middleware/error.middleware.ts` increments Redis `platform:errors:<UTC minute>` (TTL
  2 h) on every 5xx; `server/src/modules/platform-health/errors.ts` `errorsLastHour()` sums 60 keys; test
  `server/tests/platform/errors-counter.test.ts`. Then `server/src/modules/platform-tenant/*` read routes (overview, tenants list + CSV, detail, staff,
  branches, usage, status-history, tenant audit-logs) with LATERAL latest-usage join, 60-s cache under
  `cacheKey('platform', …)`, `...ForPlatform` repository functions listed in the tenant-scope allow-list.

### Admin app

- [X] T060 [US5] `admin/src/pages/{Overview,Tenants,Tenant}.tsx` + `admin/src/api/tenants.ts` + `admin/src/components/
  {StatusBadge,UsageChart}.tsx` (kit `BarChart`) per contracts/ui.md: tiles link to filtered list; table columns; tabs
  Profile (status history) · Staff · Branches · Channels (status only until US7) · Usage · Audit; tests
  `admin/src/test/{Overview,Tenants,Tenant}.test.tsx` (≤ 2 clicks to a clinic's status/staff/usage).

**Checkpoint**: T055–T057 green; console shows both clinics.

---

## Phase 8: User Story 6 — The operator suspends, reactivates or cancels a clinic (P1)

**Goal**: FR-005–FR-009 and §25 P10–P14. **Independent test**: suspend while a user is signed in → writes refused within
60 s, reads/exports work, no messages; reactivate restores.

### Tests (write first)

- [X] T061 [P] [US6] `server/tests/tenant-status/enforcement.test.ts`: for each status × Owner/non-Owner: sign-in,
  refresh, GET, a POST/PUT/DELETE (403 `organization_read_only`), every `READ_LIKE_WRITES` route allowed, forgot/reset
  allowed only when sign-in is; status change visible within the cache TTL (fake clock) and immediately after
  `bustStatus`; cancel revokes non-Owner sessions at once.
- [X] T062 [P] [US6] `server/tests/tenant-status/routes-inventory.test.ts`: enumerate every mounted clinic route
  (Express stack walk) — each non-GET is either refused under `suspended` or listed in `READ_LIKE_WRITES`.
- [X] T063 [P] [US6] `server/tests/tenant-status/jobs.test.ts`: communication tick, campaign tick, billing overdue skip
  suspended/cancelled organisations; queued messages of a suspended organisation are marked
  `message.skip.organization_suspended` by the worker; campaigns pause on suspend and resume on reactivate; cancel cancels
  them; incoming receipts and STOP still processed.
- [X] T064 [P] [US6] `server/tests/platform/lifecycle.test.ts`: suspend / reactivate / cancel with reason and step-up;
  transitions of §25 P10 (invalid → 409 `errors.status_transition_invalid`); repeat = no-op; history row + platform audit;
  role rules (finance may suspend, only owner cancels / reactivates from cancelled).
- [X] T065 [P] [US6] `server/tests/organizations/platform-owned.test.ts`: `PUT /organizations/:id` with `status` /
  `subscription_plan` leaves them unchanged; `POST /organizations` → 404 (removed) (D-4, D-5).

### Server

- [X] T066 [US6] `server/src/config/tenant-status.ts` `READ_LIKE_WRITES` (`POST /patients/search`, `POST /segments/preview`,
  `POST /segments/:id/export`, `POST /clinical-exports/cohort`, `POST /client-errors`, `POST /auth/logout`);
  `middleware/tenant-status.middleware.ts`
  `enforceTenantStatus` invoked inside `authenticate` after `setContextActor`.
- [X] T067 [US6] `auth.service`: `completeLogin` and `refreshSession` check `canSignIn`; login/refresh payload gains
  `organization: { id, status, banner }`; new `GET /auth/status` (authenticated, no grant) in `auth.routes.ts`;
  `forgotPassword`/`resetPassword` neutral when `canSignIn` is false; add to `CONTRACT`.
- [X] T068 [US6] Remove `status`, `subscription_plan` from `ORGANIZATION_UPDATABLE_FIELDS`; delete
  `ORGANIZATION_CREATE_FIELDS`, `POST /organizations` and `organizationService.createOrganization` callers move to
  `provisionTenant` (US8 — keep `cli/bootstrap.ts` working through the existing seeders until T088); update `CONTRACT` /
  `ROUTES`.
- [X] T069 [US6] Jobs: replace `status: 'active'` with `status: { in: JOB_STATUSES }` in
  `communication.repository.findAutomatedOrganizations`, `findActiveOrganizations`,
  `campaign.repository.findOrganizationsWithWork`; message worker re-checks `canRunJobs` at send time
  (`message.queue.processMessage`) and skips with `message.skip.organization_suspended`.
- [X] T070 [US6] `server/src/modules/platform-tenant` lifecycle routes (suspend, reactivate, cancel) with `requireStepUp`,
  reason validator (1–500), transition check, `OrganizationStatusChange` row, `status_changed_at`, `bustStatus`; cancel:
  revoke non-Owner sessions (`authService.revokeUser`), cancel running campaigns (`campaignService.cancel`, reason
  `organization_cancelled`), mark queued messages skipped.

### Client and admin

- [X] T071 [US6] `client/src/layout/TenantStatusBanner.tsx` in `AppShell.tsx` (past due: Owners; suspended: everyone,
  "changes and patient reminders are paused"; cancelled: Owners); `api/client.ts` on 403 `organization_read_only` →
  toast + `GET /auth/status` refetch (no toast for background calls: preference saves in `preferences/store.ts`,
  notification read-marks); 60-s polling while a banner shows; keep unsaved form values; en/ar keys; tests
  `client/src/test/layout/TenantStatusBanner.test.tsx`.
- [X] T072 [US6] `admin/src/pages/Tenant.tsx` header actions *Suspend* / *Reactivate* / *Cancel* by role with
  `admin/src/components/ReasonDialog.tsx` + step-up; history refresh; test `admin/src/test/TenantLifecycle.test.tsx`.

**Checkpoint**: quickstart scenarios 8–9 pass.

---

## Phase 9: User Story 7 — Each clinic sends messages from its own identity (P1)

**Goal**: FR-012–FR-019, §25 P20–P25, §13 rules 21–22. **Independent test**: A's own sender, B platform default; receipts
and STOP routed per organisation; no secret anywhere.

### Tests (write first)

- [X] T073 [P] [US7] `server/tests/channels/resolution.test.ts`: send through a `connected` per-tenant config (memory
  driver records the config used); `platform_default` uses the env driver; `not_connected` / `disabled` / `error` →
  `message.fail.channel_not_connected`, never another identity; decryption failure → channel `error`.
- [X] T074 [P] [US7] `server/tests/channels/settings.test.ts`: operator PUT (write-only credentials; `http` URL must be HTTPS
  and pass the SSRF guard → else 422 `errors.channel_url_not_allowed`), verify, disable, platform default; duplicate
  phone number id → 409 `errors.phone_number_id_taken`; `ChannelStatus` transitions of data-model.md; Owner
  `GET /communication/channels` shows status + sender only.
- [X] T075 [P] [US7] `server/tests/webhooks/signature-routing.test.ts`: platform route verified with `META_APP_SECRET` /
  `WHATSAPP_APP_SECRET` over the raw body before parsing; `/:endpointToken` route with the setting's app secret; one call
  with entries for two organisations routed separately; unknown number skipped and logged to `platform:webhook-errors`;
  shared platform number → STOP opts out only the organisation that last messaged the phone.
- [X] T076 [P] [US7] `server/tests/channels/embedded-signup.test.ts` (Graph API faked through `safeRequest` stub): code
  exchange, subscribe app, register number, setting `connected` with ids and display number; failure →
  `errors.channel_connect_failed`; refused under suspended; requires Message Templates Write.
- [X] T077 [P] [US7] `server/tests/security/no-secrets.test.ts`: every channel / platform answer, log line captured during
  the suite and CSV export contains no credential value (only `credentials_hint`) (SC-005).

### Server

- [X] T078 [US7] `server/src/modules/channel/*` (repository, service, validator, routes): settings CRUD for the platform
  (`PUT /platform/tenants/:id/channels/:channel`, `verify`, `disable`, `platform-default`, `GET …/channels`), clinic
  `GET /communication/channels` and `POST /communication/channels/whatsapp/connect` (Message Templates Write; add to
  `CONTRACT`, `ROUTES`, `PLATFORM_ROUTES`); credentials sealed with AAD `organization:<org>:<channel>:credentials`;
  `credentials_hint` last 4; `endpoint_token` random 32 bytes hex for manual WhatsApp.
- [X] T079 [US7] `shared/channels/index.ts` `driverFor(channel, organizationId)` (async, per-tenant config → injected
  `MetaWhatsAppConfig` / `HttpSmsConfig` / SMTP with `fromName` + `replyTo`); `post-json.ts` uses `safeRequest`;
  `mailer.ts` `Mail` gains `fromName`, `replyTo`; `message.queue.processMessage` passes `row.branch.organization_id`;
  `isChannelAvailable(orgId, channel)` used by `communication.triggers` and `GET /communication-settings`.
- [X] T080 [US7] Embedded Signup service `server/src/modules/channel/embedded-signup.ts`: Graph calls through
  `safeRequest` (`/oauth/access_token`, `/<waba>/subscribed_apps`, `/<phone>/register` with a generated sealed PIN,
  phone number read); token failure later → status `error`.
- [X] T081 [US7] Webhooks: `webhook.routes.ts` adds `POST|GET /whatsapp/:endpointToken`; `webhook.validator`
  verifies with the platform secrets or the setting's app secret before parsing; `webhook.service` loops every entry,
  routes by `metadata.phone_number_id` → organisation (shared platform number → per-message organisation), passes
  `organizationIds` to receipt matching and opt-out (replacing T022's temporary resolution); errors pushed to
  `platform:webhook-errors` (capped 100).
- [X] T082 [US7] Fair send queue: `message.queue` enqueues with `priority` from `messages:inflight:<org>` (incr on queue,
  decr on finish, priority = min(inflight, 1000)); test `server/tests/channels/fairness.test.ts` (a 500-message campaign
  of A does not delay B's reminder beyond the first batch).

### Client and admin

- [X] T083 [US7] `client/src/api/communication.ts` `channels()` / `connectWhatsApp()`;
  `client/src/components/messages/ConnectWhatsAppButton.tsx` (loads Meta SDK on demand with app id / config id from the
  API, `FB.login` with `config_id`, `response_type: 'code'`, listens for `WA_EMBEDDED_SIGNUP`, posts the result; hidden
  when `embedded_signup` is null → "Ask support to connect"); `pages/AdminCommunication.tsx` channel card uses
  `channels()` statuses (`components/messages/channels.ts` `MODE_VARIANTS` + `connected`, `not_connected`, `error`,
  `disabled`, `platform_default`); en/ar keys; tests `client/src/test/components/messages/ConnectWhatsApp.test.tsx`.
- [X] T084 [US7] `deploy/Caddyfile` app-host CSP adds `script-src https://connect.facebook.net`, `frame-src
  https://www.facebook.com https://web.facebook.com`, `connect-src https://www.facebook.com https://graph.facebook.com`
  (app host only); `server/tests/architecture/security.test.ts` asserts the admin host CSP has no third-party source.
- [X] T085 [US7] `admin/src/pages/Tenant.tsx` Channels tab: status, sender, hint, last error; *Enter credentials* form per
  provider (write-only fields), *Verify*, *Disable*, *Use platform default* (reason + step-up); test
  `admin/src/test/TenantChannels.test.tsx`.

**Checkpoint**: quickstart scenarios 10–12 pass.

---

## Phase 10: User Story 8 — The operator creates a new clinic (P2)

**Goal**: FR-010–FR-011, §25 P15. **Independent test**: create clinic B; Owner sets a password and finds defaults.

- [X] T086 [P] [US8] `server/tests/platform/provision.test.ts`: all-or-nothing (fault injected in the last seeder → nothing
  persists), slug pattern `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$` and uniqueness (409 `errors.slug_taken`), Owner e-mail
  taken (409 `errors.owner_email_taken`), roles / catalogue / templates / automations / services / billing defaults
  present, set-password e-mail in the organisation language, platform audit entry, history row `null → active`.
- [X] T087 [US8] Seeders accept a transaction client (`db = prisma`): `permission.service.provisionDefaultRoles`,
  `clinical-catalog seedOrganization`, `communicationService.seedOrganization`, `seedBranchServices`;
  `server/src/modules/tenant/tenant.service.ts` `provisionTenant({ organization, branch, owner }, actor)` in one
  `$transaction`; `authService.sendSetPasswordLink(user)` (reset-token flow without the per-address limit) after commit.
- [X] T088 [US8] `POST /platform/tenants` (step-up, validator per data-model rules: names EN ≤ 255 required, AR ≤ 255, slug,
  ISO-2 country, `OrganizationType`, ISO 4217 currency, IANA time zone, `ar|en`, branch name / code / country, Owner first /
  last name + e-mail); `scripts/seed.ts` and `cli/bootstrap.ts` call the same seeders / `provisionTenant`;
  `provisionAllOrganizations` stays insert-only.
- [X] T089 [US8] `admin/src/pages/TenantCreate.tsx` (one form, slug pre-filled from the English name with `slugify`,
  editable; step-up; on success open the clinic page) + test `admin/src/test/TenantCreate.test.tsx`.

---

## Phase 11: User Story 9 — Support helps a locked-out user (P2)

**Goal**: FR-033–FR-034, §25 P28. **Independent test**: unlock + reset link from the console; both logs record it.

- [X] T090 [P] [US9] `server/tests/platform/support.test.ts`: staff search by e-mail (≤ 20, metadata only, across
  organisations); reset link (no password ever in request or answer), unlock clears `login:fail` / `login:lock`, revoke
  sessions; reason required; clinic audit entry with `impersonator_id` + platform audit entry; role rules.
- [X] T091 [US9] `server/src/modules/platform-support/*` (`GET /platform/staff`, `POST …/users/:userId/reset-link | unlock |
  revoke-sessions`); `authService.sendResetLink(user, { bypassRateLimit: true })` extracted from `forgotPassword`;
  `authService.unlock(userId)`.
- [X] T092 [US9] `admin/src/pages/StaffSearch.tsx` (search, rows with actions + `ReasonDialog`) + test
  `admin/src/test/StaffSearch.test.tsx` (≤ 3 clicks: search → *Unlock* → confirm).

---

## Phase 12: User Story 10 — The operator checks system health (P2)

**Goal**: FR-032, §25 P27. **Independent test**: failing part shown; failed jobs retried.

- [X] T093 [P] [US10] `server/tests/platform/health.test.ts`: readiness parts, queue counts for every registered queue,
  retry-failed (≤ 500, audited), webhook errors list, failed messages per organisation in the last 24 h.
- [X] T094 [US10] `server/src/modules/platform-health/*` (`GET /platform/health`, `POST /platform/queues/:name/retry-failed`)
  reusing `shared/health.ts checkReadiness` and a `registeredQueues()` list exported from `shared/queue.ts`.
- [X] T095 [US10] `admin/src/pages/Health.tsx` + test `admin/src/test/Health.test.tsx`.

---

## Phase 13: Polish & cross-cutting

- [X] T096 [P] `server/src/cli/rewrap-secrets.ts` (re-wrap data keys under `PLATFORM_MASTER_KEY_ID`) + start-up
  `assertKeysResolvable` over stored `kid`s (production refuses) + test `server/tests/cli/rewrap-secrets.test.ts`.
- [X] T097 [P] `e2e/console.spec.ts`: bootstrap via CLI helper, sign in with a generated TOTP code at
  `https://admin.localhost`, create a clinic, suspend it, see the clinic app's banner and a refused save, reactivate;
  `e2e/global-setup.ts` health checks on `127.0.0.1`; `deploy/compose.e2e.yaml` admin host.
  > **Amended 2026-11-06 (DOC-02):** the console, entitlements and support-session specs matched no Playwright project until `f70bc75` (2026-10-20) added the `platform` project (`e2e/playwright.config.ts:51-52`); the first recorded green run is `specs/044-launch-blockers/evidence/e2e-run.txt` (2026-10-27, tests 3-7 of 10 passed).
- [X] T098 [P] Performance check with `server/scripts/perf-timing.ts`: platform list/detail p95 < 300 ms at 50
  organisations; tenant-status overhead < 2 ms p95 on clinic routes; record in quickstart.md.
- [X] T099 [P] Docs: `docs/operations/deployment.md` (platform bootstrap, allowed-address lock-out recovery, master-key
  file and rotation, `ADMIN_ADDRESS` DNS), `docs/operations/go-live-checklist.md` (Meta Tech Provider, hosting region D3
  still blocks a second real tenant), `docs/operations/incident-response.md` (suspend a tenant, revoke platform
  sessions).
- [X] T100 Full verification: server full run, client 4 shards, `npm test -w admin`, `npm test -w packages/ui`, lints,
  type-checks, all builds, `npm ls react --all`, migration-safety check, e2e; quickstart scenarios 1–17 walked in en and
  ar; click counts filled in quickstart.md.
  > **Amended 2026-11-06 (DOC-02):** the e2e step of this task: the console, entitlements and support-session specs matched no Playwright project until `f70bc75` (2026-10-20) added the `platform` project (`e2e/playwright.config.ts:51-52`); the first recorded green run is `specs/044-launch-blockers/evidence/e2e-run.txt` (2026-10-27, tests 3-7 of 10 passed).
- [X] T101 Merge-time docs: tick Phase 7 items in `phases.md`; `docs/status-report.md` (feature log, owner walks: console in
  en/ar, Embedded Signup with a Meta test app); `CLAUDE.md` (structure: `packages/ui`, `admin/`, platform modules, counts of
  models / enums / migrations); `docs/saas-docs/CURRENT_STATE.md` (F3, F6, F7, F8, F12 fixed; D-1/D-2 fixed;
  numbering note); `specs/README.md` 027 row ✅; root `README.md` phase table and quick start (`npm ci` at the root,
  `admin` dev server).
- [X] T103 UI test and improvement pass of the super admin dashboard (`admin/`): walk every page (Overview, Clinics, Clinic with
  all tabs, Create clinic, Audit log, Admins, My account, Staff search, Health, Sign-in / factor setup) in en and ar at
  desktop and phone width with the Claude-in-Chrome tools; check RTL mirroring, overflow, empty / loading / error states,
  wording, focus, tokens, click counts (<= 3 for support actions), kit consistency; fix, add tests, record in
  `docs/status-report.md`. Before T100's final verification.
- [X] T104 Easy login in the dev environment: one-click *Dev sign-in* on the console's sign-in page — `POST|GET /api/v1/dev/platform-quick-login`
  (mounted only with `NODE_ENV=development` + `DEV_QUICK_LOGIN=true`, loopback only, signs in the oldest active platform owner
  without password or code, step-up granted, platform audit entry); `admin/src/components/DevSignIn.tsx` loaded behind
  `import.meta.env.DEV`; tests: route absent outside development, build check `scripts/check-no-dev-login.mjs` (in `build:check`).
- [X] T102 Commit, merge `027-platform-core` into `master` with `--no-ff` once CI is green, push both (CLAUDE.md finish
  rule) — **only when the owner starts `/speckit-implement`**.

---

## Dependencies & execution order

- Setup (T001–T004) → Foundational (T005–T016) → stories.
- US1 (T017–T023) and US2 (T024–T032) are independent of each other; both follow Foundational.
- US3 (T033–T049) needs US2 (admin app on `@clinic/ui`) and Foundational.
- US4 (T050–T054) needs US3 (platform router). US5 (T055–T060) needs US3 + US4.
- US6 (T061–T072): server enforcement (T061–T069, T071) needs only Foundational; console actions (T070, T072) need US5.
- US7 (T073–T085): server parts need Foundational + US1 (T022); operator tab (T085) needs US5.
- US8 (T086–T089) needs US5 and US6 (T068). US9 (T090–T092) and US10 (T093–T095) need US3 + US4.
- Polish (T096–T102) last.

## Parallel opportunities

- Foundational helpers T009–T015 in parallel after T005–T008.
- US1 and US2 in parallel (different workspaces).
- All `[P]` test tasks of a story in parallel before its implementation.
- After US5: US6 console, US7 server, US9, US10 in parallel (separate modules and pages).

## Implementation strategy

- **MVP**: Setup + Foundational + US1 (isolation fixes D-1…D-3 already valuable) → US2 → US3 → US4 → US5 → US6
  (milestone M2 core: second clinic safe, console read-only with lifecycle).
- Then US7 (needed before any second clinic sends WhatsApp), US8, US9, US10, Polish.
- Stop for the owner's walk after US6 and after US7 (Embedded Signup needs a Meta test app).

## Requirement coverage (spec FR / SC → tasks)

| FR / SC | Tasks |
|---|---|
| FR-001–FR-004 | T017, T019, T020, T021, T023 |
| FR-005–FR-009 | T005–T007, T013, T061–T070, T072 |
| FR-010–FR-011 | T007, T086–T089 |
| FR-012–FR-019 | T009, T010, T073–T085 |
| FR-020–FR-026 | T011, T012, T015, T033–T049 |
| FR-027–FR-031 | T045–T048, T055, T056, T059, T060 |
| FR-032 | T093–T095 |
| FR-033–FR-034 | T090–T092 |
| FR-035–FR-036 | T057, T058, T060 |
| FR-037–FR-039 | T050–T054 |
| FR-040–FR-041 | T024–T032, T046 |
| FR-042 | T016, every client/admin task (en + ar) |
| FR-043 | T004, T096 |
| FR-044 | T014 |
| SC-001 | T019 |
| SC-002 | T061, T063 |
| SC-003, SC-008 | T060, T092 |
| SC-004 | T050, T056 |
| SC-005 | T077 |
| SC-006 | T033, T034 |
| SC-007 | T086, T089 |
| SC-009 | T032 |
| SC-010 | T057 |
| D-1, D-2 | T018, T022, T075, T081 |
| D-3 | T023 |
| D-4, D-5 | T065, T068 |
| D-6 | T010, T079 |
