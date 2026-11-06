---
description: "Task list for 028 platform commerce and growth"
---

# Tasks: Platform Commerce and Growth

**Input**: `specs/028-platform-commerce-growth/` — plan.md, spec.md (decisions C1–C8 verified 2026-10-14), research.md
(R1–R14), data-model.md, contracts/{platform-api,platform-matrix,clinic-api-changes,ui}.md, quickstart.md. MVP
**v1.23**, constitution **1.4.0**.

**Tests**: required (constitution IX, 1.4.0); write each story's tests first and see them fail.

**Constraints**:
- One server Jest process at a time: full run `cd server; npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB
  --forceExit`; single files with `npx jest <path>`. Never run server and client suites together. Client suite in 4
  shards (`npx vitest run --shard=n/4 --maxWorkers=2`).
- Every string in `en` + `ar` in the same commit (`server/src/config/locales`, `client/public/locales`,
  `admin/public/locales`); kit components (`@clinic/ui`) and tokens only; logical utilities.
- Every new clinic route goes into `CONTRACT` (`server/tests/architecture/auth-matrix.test.ts`) and `ROUTES`
  (`server/tests/rbac/matrix.test.ts`); every platform route into `PLATFORM_ROUTES` / `CONTRACT`
  (`server/tests/platform/routes.fixture.ts`) in the task that creates it.
- Prisma only in `*.repository.ts` and `config/`; `bypassDb` only in the allow-list of T024; validators with
  `.withMessage()` keys on every write; responses through `utils/response.ts`.
- Migrations follow `20261012100200_platform_campaign_reason`; create with `npm run prisma:migrate -- --name <name>`;
  never `db push`; destructive steps carry `-- rollback-safe: <reason>` (026 migration-safety check).
- Stage files by name; never stage untracked owner files.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Record the baseline: run the full server suite, the client suite (4 shards), admin tests, all lints and
  builds on `028-platform-commerce-growth` before any change; note counts in the scratchpad.
- [X] T002 [P] Add `@simplewebauthn/server` to `server/package.json` and `@simplewebauthn/browser` to
  `admin/package.json` — exact versions (latest release at least two weeks old), `npm install` in `server/` and at the
  root; note both in plan Complexity Tracking (already listed) (research R7).
- [X] T003 [P] `server/src/config/env.ts`: `DATABASE_BYPASS_URL` (required in production), `DATABASE_MIGRATION_URL`
  (optional at runtime), `TRIAL_DAYS` (int 1–90, default 14), `TRIAL_GRACE_DAYS` (int 0–60, default 7),
  `LEAD_RETENTION_MONTHS` (int 6–60, default 24), `WEBAUTHN_RP_NAME` (default "Clinic platform"); mirror in
  `server/.env.example`, `deploy/env.production.example`; tests in `server/tests/config/env.test.ts`.
- [X] T004 `server/prisma/roles.sql` (idempotent `DO $$` blocks): create `clinic_app` (LOGIN NOSUPERUSER NOBYPASSRLS
  NOCREATEDB NOCREATEROLE) and `clinic_bypass` (LOGIN NOSUPERUSER BYPASSRLS) when missing, passwords from psql
  variables; `GRANT USAGE ON SCHEMA public`, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES`, `GRANT USAGE,
  SELECT ON ALL SEQUENCES` to both; `ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT … TO
  clinic_app, clinic_bypass`; plus `server/scripts/db-roles.ts` (`npm run db:roles`, reads `DATABASE_MIGRATION_URL`
  or a `--url`, passwords from `DB_APP_PASSWORD` / `DB_BYPASS_PASSWORD`, refuses production without them) (research R1).
- [X] T005 Prisma datasource in `server/prisma/schema.prisma`: `directUrl = env("DATABASE_MIGRATION_URL")`; update
  `server/package.json` prisma scripts and `docs` so migrations use the owner URL; `server/.env.example` gets the three
  URLs (app, bypass, migration) with development defaults.
- [X] T006 Test environment: `server/tests/setup/env.ts` derives `DATABASE_URL` (user `clinic_app`),
  `DATABASE_BYPASS_URL` (user `clinic_bypass`) from `TEST_DATABASE_URL` (password `TEST_DB_ROLE_PASSWORD`, default
  `clinic_test`) and sets `DATABASE_MIGRATION_URL = TEST_DATABASE_URL`; `tests/setup/global-setup.ts` runs `roles.sql`
  as the superuser before `migrate deploy` and re-grants after it; `tests/setup/db.ts` fixtures client stays on
  `TEST_DATABASE_URL` (superuser); CI (`.github/workflows/ci.yml`) passes the same variables to every shard.
- [X] T007 [P] Deploy: `deploy/compose.yaml` `migrate` service runs `roles.sql` with `DATABASE_MIGRATION_URL` before
  `prisma migrate deploy`; `deploy/scripts/rls-off.sql` (disables policies on every covered table — emergency only);
  `deploy/env.production.example` documents the role URLs.

---

## Phase 2: Foundational (blocks every story)

- [X] T008 Prisma schema `server/prisma/schema.prisma` — enums exactly as data-model.md (`PlanStatus`, `LimitKey`,
  `StatusCause`, `SupportAccess`, `SupportSessionMode`, `SupportSessionStatus`, `SupportSessionEndReason`,
  `AnnouncementSeverity`, `AnnouncementRoles`, `SpecialtyStatus`, `LeadSource`, `LeadStatus`, `LawfulBasis`,
  `LeadEventKind`, `DemoChannel`, `DemoStatus`, `CampaignHoldReason`); new models `Plan`, `OrganizationPlanChange`,
  `TenantLimitOverride`, `FeatureFlag`, `TenantFeatureOverride`, `SupportSession`, `PlatformPasskey`,
  `PlatformSetting`, `Announcement`, `AnnouncementDismissal`, `BodyRegion`, `Specialty`, `SpecialtyStatusChange`,
  `OrganizationSpecialty`, `Lead`, `LeadEvent`, `SpecialtyRequest`, `DemoRequest` with the columns, lengths and
  uniques of data-model.md (e.g. `Plan.code` VarChar(40) unique on `lower(code)` via migration, `SupportSession.ticket_reference`
  VarChar(60) required, `reason` VarChar(500), `minutes` SmallInt 1–60 by validator, `Lead.lost_reason` VarChar(200)?);
  `Organization` + `plan_id`, `trial_ends_at`, `status_cause` (default operator), `support_access` (default
  allowed_with_notice), `mfa_required_for_all` (default false), `logo_bytes`, `- subscription_plan`;
  `OrganizationStatusChange` + `cause`; `User` + `totp_secret` Json?, `totp_last_step` BigInt?, `recovery_codes`
  Json?, `mfa_enrolled_at`, `avatar_bytes`; `Patient` + `photo_bytes`; `AuditLog` + `support_session_id`; `Campaign` +
  `hold_reason`, `held_at`.
- [X] T009 Migration `20261014100000_commerce_growth_enum`: new enum types (create only) — rollback-safe comment.
- [X] T010 Migration `20261014100100_commerce_growth`: tables and §19 v1.23 indexes (`lower(code)` unique,
  partial uniques for primary specialty and lead e-mail / phone); data steps — insert placeholder plans `starter`,
  `clinic`, `multi_branch`, `enterprise` (EN/AR names, prices 249 / 549 / 1199 / 0, limits and module keys per research
  R3; enterprise = every module, no limits); insert `organization_plan_changes` for every organisation with
  `note = subscription_plan`, set `plan_id = enterprise`, `NOT NULL`, drop `subscription_plan` (`-- rollback-safe:
  label copied to organization_plan_changes, unread since 027`); insert body region `mouth` / `teeth` and specialty
  `dentistry` (available, `{dental.chart,dental.perio}`) and give every organisation Dentistry as primary; insert
  feature flags (one per non-essential module key + `dental.perio.3d`, default on); `platform_settings`
  (`passkey_required=false`); permission catalogue data step for `support_access:read|manage` and `plan:read` with the
  default grants of contracts/platform-matrix.md to existing system roles; test replay
  `server/tests/migrations/commerce-growth.test.ts` (every organisation has Enterprise and Dentistry primary; flags and
  plans present; the label preserved).
- [X] T011 [P] `server/src/config/modules.ts`: `MODULES` (20 keys of MVP §25 *Module registry*: kind essential /
  records / tool, specialty `core` or `dentistry`, resources, sub-features `dental.perio.3d`,
  `core.communication.automations.basic`, `core.communication.automations.all`), `RESOURCE_MODULE`, `moduleOf(resource,
  action)` (`perio_chart:analyze`, `clinical_data:export_cohort` → `dental.perio.research`), `READ_ACTIONS`;
  `server/tests/architecture/modules.test.ts` fails on a `PERMISSION_MATRIX` resource without a module or an unknown key
  in plans / flags / specialties seeds (research R2).
- [X] T012 [P] `server/src/config/platform-permissions.ts`: the 19 keys of contracts/platform-matrix.md and the role
  matrix; `admin/src/permissions.ts` mirror; `server/tests/platform/matrix.test.ts` table updated.
- [X] T013 [P] `server/src/config/permissions.ts`: rows `support_access` read / manage (Owner only), `plan` read
  (Owner, Admin); `RESOURCE_MODULE` maps both to `core.admin`; `client/src/hooks/usePermissions.ts` types unchanged.
- [X] T014 [P] Extract `server/src/shared/recovery-codes.ts` (generate 10 × 16 base32 chars = 80 bits, scrypt hash with
  per-code salt, `consume(stored, code) → next | null`, `remaining(stored)`) and `server/src/shared/challenge.ts`
  (opaque token, SHA-256 key in Redis, 5-minute TTL, purposes `code | factor_setup | passkey`, single use) from
  `server/src/modules/platform-auth/platform-auth.service.ts:45-94` and `platform-auth.repository.ts:15-30`; platform
  auth uses them; existing platform-auth tests stay green; unit tests `server/tests/shared/{recovery-codes,challenge}.test.ts`.
- [X] T015 [P] `server/src/shared/request-context.ts`: `runAsOrganization(orgId, fn)` (new context or nested override,
  keeps `requestId`), `currentOrganizationId()`; tests in `server/tests/shared/request-context.test.ts`.
- [X] T016 Server locales `server/src/config/locales/{en,ar}/translation.json`: every error key of
  contracts/platform-api.md and contracts/clinic-api-changes.md (`errors.module_not_entitled`,
  `errors.feature_not_entitled`, `errors.plan_limit_reached`, `errors.plan_code_taken`, `errors.plan_in_use`,
  `errors.plan_retired`, `errors.unknown_module`, `errors.essential_module`, `errors.stale_version`,
  `errors.trial_not_extendable`, `errors.support_access_off`, `errors.support_target_invalid`,
  `errors.no_active_owner`, `errors.support_session_not_active`, `errors.support_session_not_pending`,
  `errors.support_session_read_only`, `errors.support_session_forbidden`, `errors.support_session_ended`,
  `errors.mfa_code_invalid`, `errors.mfa_required`, `errors.challenge_invalid`, `errors.passkey_invalid`,
  `errors.announcement_window`, `errors.specialty_modules_missing`, `errors.specialty_not_assignable`,
  `errors.lead_contact_required`, `errors.lead_erased`, `errors.lead_status_transition`), limit names, module names
  EN/AR, upgrade-hint texts, notification titles (limit 80 / 100 / stopped, trial notices, support session started /
  requested / ended) and e-mail templates (clinic factor events, support session started, trial notices, progress
  notice with the "reply stop" line, passkey added / removed, factor recovery).
- [X] T017a [P] Audit registry `server/src/modules/audit/audit.registry.ts`: entries for every new clinic write route —
  `/auth/factor/*` and `/users/me/factor*` (self-audited by the MFA service as `update` of the user, no secrets),
  `/users/:id/factor/reset`, `/announcements/:id/dismiss`, `PUT /support-access`, `/support-access/sessions/:id/*`
  (self-audited in both logs) — and `server/tests/audit/registry.test.ts` rows (constitution VII).
- [X] T017 [P] Route-fixture scaffolding: extend `server/tests/platform/routes.fixture.ts` and
  `server/tests/architecture/auth-matrix.test.ts` helpers so stories add rows with one line each; add the platform
  audit expectation for each new action prefix (contracts/platform-api.md "Audit actions added").

**Checkpoint**: migrations 1–2 applied on a fresh test DB; helpers tested; full server suite green (RLS not yet on).

---

## Phase 3: User Story 1 — The database itself keeps clinics apart (P1) 🎯 MVP

**Goal**: row-level security on every clinic table (FR-001–FR-006, §25 P57–P60, C6). **Independent test**: as
`clinic_app`, an unfiltered query in clinic B's context returns only B's rows; a write carrying A's id is refused.

### Tests (write first)

- [X] T018 [P] [US1] `server/tests/rls/contract.test.ts` (connects with `DATABASE_URL` = `clinic_app`): unfiltered
  `patients` / `messages` / `perio_sites` reads in B's context return only B; insert / update with A's
  `organization_id` refused (SQLSTATE 42501); no setting → 0 rows, no error; one connection reused A → (no setting) → B
  leaks nothing (the `''` setting case); `pg_roles.rolbypassrls = false` for the app role; bypass client sees both.
- [X] T019 [P] [US1] `server/tests/architecture/rls.test.ts`: from `pg_class` / `pg_policies` / `information_schema`
  — every public table is in the exempt list of research R1 or has `relrowsecurity`, `relforcerowsecurity` and a
  policy; every table with an `organization_id` column is covered; the exempt list contains no table with
  `organization_id` except `leads` (conversion link) and `platform_audit_logs` (platform-owned, nullable).
- [X] T020 [P] [US1] `server/tests/architecture/bypass-usage.test.ts` (imports of `config/db-bypass` / `shared/bypass`
  only from the allow-list: `modules/platform-*/**`, `modules/usage/**`, `modules/platform-tenant` provisioning,
  `modules/auth/auth.repository.ts` look-up functions, `modules/webhook/**` routing, `shared/jobs.ts`, `scripts/**`,
  `src/cli/**`, `modules/lead/**`, `modules/specialty/**`, `modules/plan/**`, `modules/announcement/**` platform side)
  and `server/tests/architecture/no-array-transaction.test.ts` (no `$transaction([` in `src/`).

### Server

- [X] T021 [US1] Migration `20261014100200_row_level_security` and schema: add `organization_id` (uuid, FK →
  organizations) to the 30 child tables of data-model.md, backfill from the parent (`UPDATE … FROM` in dependency
  order: branch tables, then encounter / patient / chart / plan / exam / invoice / campaign / role children), `SET NOT
  NULL`, `SET DEFAULT NULLIF(current_setting('app.organization_id', true), '')::uuid`, index leading with
  `organization_id`; the four tables whose existing `organization_id` is **nullable** (`patients`, `appointments`,
  `encounters`, `treatment_plans`) are backfilled from their branch, set `NOT NULL` and given the same default; in
  `schema.prisma` the field `organization_id String @default(dbgenerated("NULLIF(current_setting('app.organization_id'::text, true), ''::text)::uuid")) @db.Uuid`
  with the relation; then for every covered table `ENABLE` + `FORCE ROW LEVEL SECURITY` and policy `tenant_isolation`
  `FOR ALL USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (same)`
  (`organizations`: `id = …`); `-- rollback-safe: additive columns; policies removable with deploy/scripts/rls-off.sql`.
- [X] T022 [US1] `server/src/config/db.ts`: base `PrismaClient` + `$extends({ query: { $allOperations } })` that, with
  `currentOrganizationId()`, runs `base.$transaction([base.$executeRaw\`SELECT set_config('app.organization_id',
  ${org}, true)\`, query(args)])`, else `query(args)`; export a `Proxy` whose `$transaction(fn, opts)` runs
  `base.$transaction(async (tx) => { set_config(org); return fn(tx) }, opts)` and throws on the array form; keep
  `pingDatabase`, `tableRowCounts`, `appliedMigrationNames`, `storageKeysInUse` working (they move to the bypass client
  where they read across organisations); unit tests `server/tests/config/db-rls.test.ts` (setting present inside a
  callback; global client call inside a callback still scoped; no context → no setting).
- [X] T023 [US1] `server/src/config/db-bypass.ts` (`bypassDb` on `DATABASE_BYPASS_URL`) and
  `server/src/shared/bypass.ts` `withBypass(purpose, fn, { organizationId? })` (sets the setting when given so column
  defaults fill; logs `bypass.job` lines for job purposes); start-up check in `server/src/server.ts` /
  `config/env.ts`: production refuses to start when the `DATABASE_URL` role is superuser or `rolbypassrls`, or the
  bypass URL is missing; development logs a warning (test in `server/tests/config/db-roles.test.ts`).
- [X] T024 [US1] Move cross-organisation reads and writes to the bypass client: `modules/auth/auth.repository.ts`
  (find user by e-mail, by id for refresh / reset / quick-login, organisation status for sign-in), every
  `modules/platform-*/*.repository.ts`, `modules/usage/usage.repository.ts`, provisioning
  (`platform-tenant.service.provisionTenant` with `withBypass('provision', …, { organizationId })`),
  `modules/webhook` routing look-ups (phone number id → organisation, endpoint token), `shared/jobs` organisation
  listing (`forEachJobOrganization`), `scripts/seed.ts`, `scripts/seed-report-demo.ts`, `src/cli/*` (bootstrap, demo
  clinic, storage-copy, verify-restore, platform-bootstrap, rewrap-secrets); T020 passes.
- [X] T025 [US1] Run every per-organisation unit of work inside `runAsOrganization`: `forEachJobOrganization`
  iterations; BullMQ processors of `audit.queue.ts` (entry's organisation), `message.queue.ts` (message's
  organisation, resolved by the bypass when missing from job data), `patient-import.queue.ts`, `campaign.queue.ts`,
  `communication.queue.ts`, `usage.queue.ts` (bypass), webhook handlers after routing, notification listeners (inherit
  the request context — verify), `shared/tenant-tx.ts withOrganization` rewritten on the base client (keeps its 027
  test).
- [X] T026 [US1] Make the whole server suite green as `clinic_app`: wrap direct service / repository calls in tests
  that run outside a request in `runAsOrganization(orgId, …)` (helper `asOrg` in `server/tests/setup/auth.ts`), never
  weakening an assertion; record every changed suite in the scratchpad; T018–T020 pass.
- [X] T027 [US1] Performance: run `npx tsx scripts/perf-data.ts` + `scripts/perf-timing.ts` with RLS on; record p50 /
  p95 per endpoint vs D14 budgets in `quickstart.md` "Recorded results"; if a budget fails, wrap that endpoint's reads
  in one `withOrganization` transaction (research R1 fallback) and re-measure.
- [X] T028 [P] [US1] Docs: `docs/operations/deployment.md` (creating the roles on a managed database, the three URLs,
  verifying with `rls-check`), `docs/operations/incident-response.md` (`rls-off.sql` as a platform-owner emergency
  step); `server/src/cli/rls-check.ts` (prints covered / exempt tables and the app role's bypass flags).

**Checkpoint**: RLS on, full suite green as `clinic_app`, budgets recorded.

---

## Phase 4: User Story 2 — A clinic sees only the modules it is entitled to (P1)

**Goal**: FR-007–FR-013, §25 P31–P33, §6 rule 23, C4. **Independent test**: turn `dental.perio` off for clinic A —
perio records readable, creation refused and hidden; clinic B unchanged.

### Tests (write first)

- [X] T029 [P] [US2] `server/tests/entitlements/resolve.test.ts`: table over plan ∋ / ∌, override on / off / expired,
  specialty has / lacks, flag on / off / scheduled, essential modules always on (P32).
- [X] T030 [P] [US2] `server/tests/entitlements/routes.test.ts`: tool module off → every route of
  `core.segmentation`, `dental.perio.research`, `clinical.exchange` (except `GET /patients/:id/clinical-export`) answers
  403 `errors.module_not_entitled`; record module off (`dental.perio`, `dental.chart`, `core.billing.insurance`,
  `core.intake`) → reads 200, writes 403; payload `modules` / `read_only_modules` / `features` match; a change is seen
  after the cache bust; two-organisation check (B unaffected).
- [X] T031 [P] [US2] Client tests `client/src/test/entitlements/*.test.tsx`: navigation hides segmentation / campaigns /
  research / exchange entries when the modules are off; perio tab shows `NotInPlanNotice` and no *New exam*; route
  guard redirects for tool modules; `useEntitlements` helpers.

### Server

- [X] T032 [US2] `server/src/modules/entitlement/` (repository, service): `resolve(orgId)` → `{ modules,
  readOnlyModules, features, sources }` per P32 (plan module keys, live tenant feature overrides, organisation
  specialties' module keys, flags with `starts_at`), cached `remember(cacheKey(orgId,'entitlements'), 60 s)` with a
  global version key bumped by flag changes; `bust(orgId)`; `hasModule`, `hasFeature`; call `bust` from status changes
  (`platform-tenant.service.changeStatus`).
- [X] T033 [US2] `server/src/modules/permission/permission.service.ts` `effectivePermissions`: intersect with the
  resolution (tool off → pair removed; record module off → only `READ_ACTIONS` kept); `server/src/middleware/role.middleware.ts`
  answers 403 `errors.module_not_entitled` when the role grants the pair but the module is off; route option
  `allowWhenModuleOff` on `GET /patients/:id/clinical-export`.
- [X] T034 [US2] `server/src/middleware/feature.middleware.ts` `requireFeature(key)` (403 `errors.feature_not_entitled`)
  and `server/src/modules/auth/auth.service.ts` `openSession` + `GET /auth/status` payload: `modules`,
  `read_only_modules`, `features`, `organization.plan`, `organization.trial_ends_at` (contracts/clinic-api-changes.md).
- [X] T035 [US2] `org.multibranch`: `server/src/modules/branch/branch.service.ts` `createBranch` / reactivation refuse a
  second active branch when the module is off (403 `errors.module_not_entitled`); test in
  `server/tests/entitlements/multibranch.test.ts`.
- [X] T036 [US2] Platform `GET /platform/tenants/:id/features` (module state + sources) in
  `server/src/modules/platform-tenant/` with route-fixture rows; no patient data.

### Client and console

- [X] T037 [US2] `client/src/hooks/useEntitlements.ts`, `client/src/context/AuthContext.tsx` (store modules /
  features), `client/src/components/plan/NotInPlanNotice.tsx`; hide create / edit actions of read-only record modules
  in `components/perio/*`, `components/dental/*` (chart editing), `components/intake/*`, insurance pages, billing and
  documents upload, plans; `api/client.ts` maps `errors.module_not_entitled` to a translated toast; locales en/ar.
- [X] T038 [US2] Console *Features* tab in `admin/src/pages/Tenant.tsx` (`admin/src/components/tenant/FeaturesTab.tsx`):
  module list with state badges (on / read-only / off) and source chips; locales en/ar; admin test.

**Checkpoint**: entitlements enforced on both sides; existing organisations (Enterprise) see no change.

---

## Phase 5: User Story 3 — The operator manages plans (P1)

**Goal**: FR-014–FR-017, §25 P34. **Independent test**: create plan *Clinic*, assign it to clinic A with a reason —
limits and modules follow.

- [X] T039 [P] [US3] Tests `server/tests/plans/plans.test.ts`: create (module keys validated, code unique
  case-insensitive), edit with `updated_at` stale check, retire / unretire, delete refused when ever assigned (409
  `errors.plan_in_use`), assign with reason + step-up writes `organization_plan_changes` and busts entitlements,
  retired plan not assignable, matrix (owner write; others read), audit entries.
- [X] T040 [US3] `server/src/modules/plan/` (repository on the bypass client, service, controller, validator, routes)
  — `GET/POST /platform/plans`, `PATCH /platform/plans/:id`, `POST /:id/retire|unretire`, `DELETE /:id`, `GET
  /platform/modules`; mounted in `server/src/platform.router.ts`; route-fixture rows.
- [X] T041 [US3] `PUT /platform/tenants/:id/plan` (`tenants:plan`, step-up, `{ plan_id, reason }`) in
  `platform-tenant`: writes `organization_plan_changes`, busts entitlements and limits caches, clears limit notice keys
  (R3); tenant detail answers `plan` and the plan history merged with the status history.
- [X] T042 [P] [US3] Console `admin/src/pages/Plans.tsx` (+ `components/plans/PlanEditor.tsx` drawer: names EN/AR,
  prices with the "placeholder" badge, limits with *Unlimited* toggles, module checklist grouped by kind, public, order),
  `admin/src/api/plans.ts`, navigation group *Commerce*; locales; admin tests.
- [X] T043 [US3] Console clinic header shows the plan; *Change plan* dialog (plan select excluding retired, reason,
  step-up) on the *Plan & limits* tab (`admin/src/components/tenant/PlanLimitsTab.tsx`, history list); admin test.

---

## Phase 6: User Story 4 — Limits are enforced with an upgrade hint (P1)

**Goal**: FR-018–FR-023, §25 P35–P40, C3. **Independent test**: 3-user plan, add a 4th → refused with limit and hint;
override to 4 → saves.

### Tests (write first)

- [X] T044 [P] [US4] `server/tests/limits/guard.test.ts`: users (create, reactivate, `is_provider` on), providers,
  branches (create, reactivate), storage (document upload, patient photo, avatar, logo) refused at the limit with
  `error.details { limit, allowed, used, upgrade_hint }`; ten concurrent user creations at limit − 1 → exactly one
  succeeds; downgrade below usage deactivates nothing; override applies and expires; support-session requests not
  counted (with US8).
- [X] T045 [P] [US4] `server/tests/limits/messages.test.ts`: manual send / resend refused at 100 %; campaign gets
  `hold_reason = plan_limit` and resumes on a new month / upgrade; confirmations and reminders through the clinic's own
  channel always sent (counted); through `platform_default` sent to 110 % then `skipped` with
  `errors.plan_limit_reached`; other automations refused at 100 %; counter restarts on the first day in the
  organisation's time zone; 80 % / 100 % / stopped notices once per month, re-armed by an upgrade.

### Server

- [X] T046 [US4] `server/src/modules/limit/` (repository, service): `effective(orgId)`, `usage(orgId)` (active users,
  active providers, active branches, messages this month excluding support / platform, documents bytes + image bytes),
  `guard(orgId, kind, fn)` (transaction with `pg_advisory_xact_lock(hashtextextended(org || ':' || kind, 0))`, recount,
  403 details), `messageDecision(orgId, { trigger, channelSource })`; upgrade hint from `SUPPORT_*`.
- [X] T047 [US4] Wire the guard: `server/src/modules/user/user.service.ts` (`createUser`, `updateUser` reactivation /
  `is_provider`), `branch.service.ts` (`createBranch`, reactivation in `updateBranch`), `document.service.ts`
  (`upload`), `server/src/shared/images.ts` `storeImage` (+ write `photo_bytes` / `avatar_bytes` / `logo_bytes`);
  `server/src/modules/usage/usage.repository.ts` adds image bytes to `storage_bytes`.
- [X] T048 [US4] Messages: `message.service.ts` `send`, `resend`, `queueAutomatic`, `queueCampaignMessage` call
  `messageDecision`; refused automatic messages stored `skipped` with the reason; `campaign.runner.ts` holds a campaign
  (`hold_reason`, `held_at`) at the cap and clears it when quota returns.
- [X] T049 [US4] Notices: `server/src/modules/limit/limit.notices.ts` — Redis `SET NX` keys
  `limit:notice:<org>:<yyyy-mm>:<80|100|stopped>` (40-day TTL), 023 notifications to holders of `plan:read` + e-mail to
  Owners; re-armed (keys deleted) by plan change and override changes.
- [X] T050 [US4] Platform routes `GET /platform/tenants/:id/limits`, `PUT|DELETE /platform/tenants/:id/limits/:limit`
  (`tenants:limits`, step-up, `{ value|null, reason, ends_at }` — `ends_at` future and ≤ 2 years, reason 3–500),
  `GET /platform/overrides/ending?days=14`; route-fixture rows; tests in `server/tests/limits/overrides.test.ts`.
- [X] T051 [US4] Clinic `GET /plan` (`plan:read`) in `server/src/modules/plan-usage/`; CONTRACT / ROUTES rows;
  isolation test (B's token never sees A's usage).

### Client and console

- [X] T052 [P] [US4] `client/src/pages/PlanUsage.tsx` (Settings → *Plan and usage*, Owner / Admin): plan, modules
  (included / read-only / not included), limit bars (`ProgressBar`), overrides, trial days, upgrade contacts;
  `client/src/api/plan.ts`; nav entry; locales; tests.
- [X] T053 [P] [US4] `client/src/api/client.ts` + toast: `errors.plan_limit_reached` shows "allows N, you have N" and
  the hint (Owner: contacts; others: "ask your clinic Owner"); form values kept; test.
- [X] T054 [US4] Console *Plan & limits* tab: usage bars per limit (80 % / 100 % colours), *Override limit* dialog,
  *Remove*; overview tiles "near / over a limit" and "overrides ending in 14 days"; locales; admin tests.

---

## Phase 7: User Story 5 — The operator switches features on or off (P2)

**Goal**: FR-024–FR-025, §25 P44. **Independent test**: global `dental.perio.3d` off → gone everywhere; on for clinic
A until Friday → only A.

- [X] T055 [P] [US5] Tests `server/tests/feature-flags/flags.test.ts`: global off / on, scheduled start, per-tenant
  override until `ends_at`, essential module refused (422), audit before / after, entitlement version bump.
- [X] T056 [US5] `server/src/modules/feature-flag/` — `GET /platform/feature-flags`, `PUT /platform/feature-flags/:key`
  (step-up), `PUT|DELETE /platform/tenants/:id/features/:key` (`features:write`, step-up, `{ enabled, reason, ends_at }`);
  route-fixture rows.
- [X] T057 [US5] Sub-features: `communication.triggers.ts` checks `hasFeature(org, 'core.communication.automations.basic'
  | '.all')` per trigger; communication settings routes use `requireFeature` for the automation toggles; client hides
  the 3-D perio view (`Perio3DView` entry points) and automation toggles without the feature; tests.
- [X] T058 [P] [US5] Console `admin/src/pages/FeatureFlags.tsx` + override dialog on the *Features* tab; locales; tests.

---

## Phase 8: User Story 6 — A clinic can start on a trial (P2)

**Goal**: FR-026–FR-030, §25 P41–P43, C2. **Independent test**: create a trial clinic, banner shows days left,
extend, activate.

- [X] T059 [P] [US6] Tests `server/tests/trials/trials.test.ts`: state-machine table (trialing → past_due →
  suspended with cause `trial_ended`; extend from each; activate from each; operator suspension not lifted by extend /
  activate — 409); daily run at fixed `--at` times (notices 3 days / last day / grace end with the reminder-stop date;
  transitions; idempotent rerun); banner `trial_days_left`; no automatic cancel.
- [X] T060 [US6] `server/src/shared/tenant-status.ts` (`bannerOf` trial fields) and `platform-tenant.service`:
  `changeStatus` records `cause`; `provisionTenant` accepts `trial`, `plan_id` (default `clinic` when trial),
  sets `trial_ends_at = now + TRIAL_DAYS`; `extendTrial` (`tenants:trial`, `{ days 1–90 | ends_at, reason }`) and
  `activate` (`tenants:activate`, step-up, `{ plan_id, reason }`) routes with route-fixture rows.
- [X] T061 [US6] `server/src/modules/trial/` `trial.service.runDaily(now)` + BullMQ repeatable `platform:trials`
  (daily 01:20, `usage.queue.ts` pattern) + `server/src/cli/trials-tick.ts` / `server/scripts/trials-tick.ts --at <ISO>`;
  notifications + e-mails to Owners; transitions through `changeStatus` (cache busts, history, platform audit actor
  *system*); also sweeps expired pending support sessions (US9) and lead anonymisation (US12) when those exist.
- [X] T062 [P] [US6] Console: create-clinic form *Trial* toggle; clinic header *Extend trial* (reason dialog) and
  *Activate* (plan + reason + step-up); overview tile "trials ending this week"; locales; admin tests.
- [X] T063 [P] [US6] Client `client/src/layout/TenantStatusBanner.tsx`: "Trial — N days left" for Owners, "Trial ended —
  contact us" during the grace; locales; test.

---

## Phase 9: User Story 7 — Clinic Owners and Admins use a second factor (P1)

**Goal**: FR-031–FR-035, §6 rule 22, C5. **Independent test**: an Owner signs in → must set up; next sign-in asks a
code.

### Tests (write first)

- [X] T064 [P] [US7] `server/tests/mfa/sign-in.test.ts`: login of a user with a factor → `{ challenge: 'code' }` and no
  cookie; verify with code / recovery code → session; replayed code refused; wrong codes count towards §6 rule 8
  lock-out (shared counter) and a new secret does not reset it; Owner / Admin without factor → `factor_setup` only;
  `mfa_required_for_all` applies to everyone; reset-password returns the challenge; dev quick-login skips only in
  development; e-mails sent (recovery code used, regenerated, turned off, reset, failed code throttled).
- [X] T065 [P] [US7] `server/tests/mfa/self-service.test.ts`: `GET/DELETE /users/me/factor`,
  `POST /users/me/factor/recovery-codes`, `DELETE` refused when required (403 `errors.mfa_required`),
  `POST /users/:id/factor/reset` (Users Write, not self), platform `POST /platform/tenants/:id/users/:userId/factor-reset`
  (support / owner, step-up, both audit logs); isolation (B's admin cannot reset A's user).

### Server

- [X] T066 [US7] `server/src/modules/mfa/` (repository, service): enrol (`totp.generateSecret`, `secret-box.seal` with
  AAD `user:<id>:totp`), confirm (first code → `mfa_enrolled_at`, 10 recovery codes), verify (`totp.verify` with
  `totp_last_step` claim, recovery `consume`), disable, regenerate, reset; `isRequired(user, org)` (holds `owner` or
  `admin` system role, or `mfa_required_for_all`).
- [X] T067 [US7] `server/src/modules/auth/auth.service.ts` `completeLogin` returns the challenge per research R5;
  routes `POST /auth/factor/verify`, `/auth/factor/setup`, `/auth/factor/confirm` (sign-in limiter of 026 rule 17);
  reset-password (`:299-319`) returns the challenge for a user with / requiring a factor; failures call
  `recordLoginFailure` / `lockAccount`; CONTRACT rows (public routes list in `auth-matrix.test.ts`).
- [X] T068 [US7] Self-service and admin routes in `server/src/modules/user/` (`/users/me/factor*`,
  `/users/:id/factor/reset`), `PUT /organizations/:id` accepts `mfa_required_for_all` (Organization Write); platform
  route in `platform-support` (`staff:factor_reset`); e-mails through `shared/mailer.ts`; CONTRACT / ROUTES /
  route-fixture rows; audit entries.

### Client and console

- [X] T069 [US7] `client/src/pages/Login.tsx` second step (code, *Use a recovery code*), `client/src/pages/FactorSetup.tsx`
  (QR with `qrcode-generator`, confirm, recovery codes once with *Copy* / *Download*), `client/src/api/mfa.ts`;
  locales; tests (`client/src/test/pages/Login.mfa.test.tsx`, `FactorSetup.test.tsx`).
- [X] T070 [P] [US7] *My account → Security* card (`client/src/components/mfa/SecurityCard.tsx`), Users list factor
  column + *Reset second factor* (Users Write), `AdminOrg` toggle *Require two-step sign-in for everyone*; locales; tests.
- [X] T071 [P] [US7] Console clinic *Staff* tab: factor column and *Reset second factor* (reason + step-up); locales;
  admin test.

---

## Phase 10: User Story 8 — Support looks inside a clinic, read-only (P2)

**Goal**: FR-036, FR-037a, FR-038–FR-042, §25 P45–P52, §6 rule 24, §17 rule 9, C1. **Independent test**: start a
30-minute read-only session as A's receptionist, saving refused, A's Owner ends it.

### Tests (write first)

- [X] T072 [P] [US8] `server/tests/support-sessions/state.test.ts`: `shared/support-session-status.ts` transition
  table (pending → active | declined | expired; active → ended; everything else refused).
- [X] T073 [P] [US8] `server/tests/support-sessions/read-only.test.ts`: start (role, step-up, ticket + reason, minutes
  1–60, target active and same organisation); setting *off* → 403 `errors.support_access_off`; *approval_required* →
  pending; hand-off code single use / 60 s / only from an allowed address (404 otherwise); support token: GET works,
  every write 403 `errors.support_session_read_only`; deny-list routes 403 `errors.support_session_forbidden`; end by
  operator / Owner / expiry / setting off / platform sign-out / admin deactivated or role changed / target deactivated
  → next request 401 `errors.support_session_ended`; every request writes a clinic audit entry (with
  `impersonator_id`, `support_session_id`) and a platform `support_session.request` entry; Owners notified (bell +
  e-mail); limits not counted; no refresh token or cookie issued; isolation (session of A never reads B).

### Server

- [X] T074 [US8] `server/src/shared/support-session-status.ts` and `server/src/modules/support-session/`
  (repository with bypass for platform reads, service: start, open → hand-off code in Redis
  `support:handoff:<sha256>` TTL 60 s, end, cache `support-session:<sid>` 5 s, `endAllFor(org | admin | user, reason)`);
  platform routes `GET /platform/support-sessions`, `POST /platform/tenants/:id/support-sessions`,
  `POST /platform/support-sessions/:id/open|end`; route-fixture rows.
- [X] T075 [US8] Clinic `POST /auth/support-session` (per-address limit `rateLimit({ bucket: 'support-exchange', limit:
  10, window: 15 min })` (constitution 1.4.1), address in `PLATFORM_ALLOWED_IPS` via `shared/ip-allowlist.ts`,
  `GETDEL` code, JWT `aud: clinic` with `sid`, `imp`, `ro`, `exp` = session end, login payload of the target with
  `support_session`) and `POST /auth/support-session/end`; added to the public-route list with a reason.
- [X] T076 [US8] `server/src/middleware/auth.middleware.ts`: tokens with `sid` → session check (Redis then row), admin
  and target status checks, `req.supportSession`; `server/src/config/support-session.ts` deny list +
  `server/src/middleware/support-session.middleware.ts` (read-only writes, deny list) mounted right after
  `authenticate`; limit service skips counting when `req.supportSession`.
- [X] T077 [US8] Audit: `server/src/middleware/audit.middleware.ts` records every request of a support session (reads
  included) with `impersonator_id`, `user_id` = target, `support_session_id`; `platform-audit.service.recordQuietly`
  `support_session.request` (method, route pattern, status); `GET /audit-logs?support_session=` filter and
  `impersonator` / `support_session_id` in answers.
- [X] T078 [US8] Ending triggers: `platform-auth.service.logout` → `endAllFor(admin, operator_signed_out)`;
  `platform-admin.service` deactivate / role change → `operator_changed`; `user.service` deactivate →
  `target_deactivated`; `PUT /support-access` *off* → `setting_off`.
- [X] T079 [US8] Clinic `server/src/modules/support-access/`: `GET /support-access` (`support_access:read`),
  `PUT /support-access` (`support_access:manage`, recorded in both logs), `POST /support-access/sessions/:id/end`;
  Owner notifications (023 notifications + e-mail) on start / request; CONTRACT / ROUTES rows; isolation tests.

### Client and console

- [X] T080 [US8] `client/src/pages/SupportSession.tsx` (route `/support-session`, reads `#code`, exchanges, stores the
  token in memory, `api/client.ts` `supportMode` disables refresh), `client/src/layout/SupportSessionBanner.tsx`
  (mode, operator, countdown, *End session*) in `AppShell`, "session ended" screen on 401
  `errors.support_session_ended`; locales; tests.
- [X] T081 [US8] `client/src/pages/SupportAccess.tsx` (Settings, Owner): setting (3 options), active sessions with
  *End*, history with *View activity* → `/admin/audit-log?support_session=<id>`; `client/src/api/support-access.ts`;
  nav entry; locales; tests.
- [X] T082 [US8] Console: clinic *Support access* tab (`admin/src/components/tenant/SupportTab.tsx`: setting shown,
  sessions, *Start session* dialog — staff select, mode read-only, ticket, reason, minutes, step-up — then *Open*),
  `admin/src/pages/SupportSessions.tsx` (all sessions, *Open*, *End*), `admin/src/api/support.ts`; locales; tests.

---

## Phase 11: User Story 9 — Full support access only with the Owner's approval (P2)

**Goal**: FR-037, C1. **Independent test**: request full access, Owner approves, support edits an appointment, a role
change is refused, the audit entry names the operator.

- [X] T083 [P] [US9] Tests `server/tests/support-sessions/full.test.ts`: full requested by platform owner only (support
  403); target holding Owner refused (422 `errors.support_target_invalid`); no active Owner → 409
  `errors.no_active_owner`; pending until approved; approve → active with expiry from approval; one approval = one
  session; decline → operator notified, nothing starts; pending expires after 30 minutes (trials job sweep); approving
  Owner deactivated before start → approval void; writes allowed and audited with the operator; deny list still
  refused (roles, passwords, factors, channels, exports, campaigns).
- [X] T084 [US9] Server: pending flow in `support-session.service` (approval requirement from mode or setting),
  `POST /support-access/sessions/:id/approve|decline` (`support_access:manage`), expiry sweep in
  `trial.service.runDaily` and lazily on read; platform notification of the decision (platform audit + console list
  status); CONTRACT / ROUTES rows.
- [X] T085 [P] [US9] Client: pending requests on *Support access* with *Approve* / *Decline*, bell notification linking
  there; locales; tests.
- [X] T086 [P] [US9] Console: *Full* mode in the start dialog (platform owner only; staff list excludes Owners and is
  sorted least-privileged first), pending state with countdown, decline / expiry shown; locales; tests.

---

## Phase 12: User Story 10 — Operators can sign in with a passkey (P2)

**Goal**: FR-043–FR-044a, §25 P53–P54, C7. **Independent test**: add two passkeys, sign in with one, step-up with
one; under *passkey required* a code sign-in is recovery.

- [X] T087 [P] [US10] Tests `server/tests/passkeys/passkeys.test.ts` (registration and assertion with a software
  authenticator fixture built from `@simplewebauthn/server` test helpers or recorded vectors): register after step-up,
  user verification required, RP id = `ADMIN_URL` host, wrong origin refused; sign-in second step with a passkey;
  step-up with a passkey; zero counters accepted; regression on a device-bound credential flagged
  (`auth.passkey_counter_regression`) not refused; remove after step-up; e-mails; `passkey_required` with ≥ 2 passkeys
  → code accepted as recovery (`auth.factor_recovery`, `register_passkey: true`); code sign-in with passkeys →
  `auth.factor_downgrade`.
- [X] T088 [US10] `server/src/modules/platform-auth/` passkey repository / service (challenges via
  `shared/challenge.ts` purpose `passkey`), routes `GET /platform/auth/passkeys`, `POST /platform/auth/passkeys/options`,
  `POST /platform/auth/passkeys`, `DELETE /platform/auth/passkeys/:id`, `POST /platform/auth/passkey/options|verify`;
  login answer `factors`; route-fixture rows.
- [X] T089 [US10] `server/src/modules/platform-settings/` (or inside `platform-admin`): `GET/PUT /platform/settings`
  (`settings:write`, step-up) for `passkey_required`; enforcement in `platform-auth.service` verify.
- [X] T090 [P] [US10] Console: `admin/src/pages/MyAccount.tsx` *Passkeys* card (add with name, list, remove),
  `admin/src/pages/SignIn.tsx` passkey step (default when registered, *Use code instead*), step-up dialog passkey
  option, `admin/src/pages/Settings.tsx` toggle; `admin/src/api/passkeys.ts` with `@simplewebauthn/browser`; locales;
  tests (browser API mocked).

---

## Phase 13: User Story 11 — The operator curates the specialty registry (P2)

**Goal**: FR-045–FR-050, §26 G1–G4, G7. **Independent test**: add Dermatology as planned; *available* refused without
modules; set clinic A's specialties.

- [X] T091 [P] [US11] Tests `server/tests/registry/registry.test.ts`: body regions and specialties CRUD (slug
  `^[a-z0-9-]{2,60}$` unique, bilingual), status change needs a note and writes history, *available* / *partial*
  refused without existing module keys (422 `errors.specialty_modules_missing`), consistency check flags an unknown
  key; tenant specialties (≥ 1, exactly one primary, only available / partial / beta → else 422) bust entitlements;
  provisioning gives Dentistry to dental clinics; `GET /specialties/mine`; matrix rows.
- [X] T092 [US11] `server/src/modules/specialty/` (repository on the bypass client for platform routes, service,
  validator, routes) — `/platform/body-regions*`, `/platform/specialties*`, `POST /platform/specialties/:id/status`;
  `server/src/modules/specialty/specialty.seed.ts` starter registry (insert-only by slug, research R10) called from
  `provisionAllOrganizations` / `scripts/seed.ts`; start-up consistency check.
- [X] T093 [US11] `PUT /platform/tenants/:id/specialties` (`tenants:specialties`) and `provisionTenant` specialties
  input (Dentistry default for `dental_clinic`); clinic `GET /specialties/mine`; entitlement bust; CONTRACT / ROUTES /
  route-fixture rows; isolation test.
- [X] T094 [P] [US11] Console `admin/src/pages/Specialties.tsx` (tree by body region, status chips, inconsistent flag,
  editor drawer with coverage lines EN/AR and ratings, status dialog with note), body-region editor, Profile tab
  *Specialties* editor; `admin/src/api/registry.ts`; navigation *Growth*; locales; tests.

---

## Phase 14: User Story 12 — The operator records leads and requests (P2)

**Goal**: FR-051–FR-059, §26 G5–G10, G13, C8. **Independent test**: two leads with the same phone in different
formats → duplicate offered; demo scheduled; erasure keeps counts.

- [X] T095 [P] [US12] Tests `server/tests/leads/leads.test.ts`: `shared/lead-status.ts` transition table; create with
  lawful basis, origin and consents (text version required with a consent time); de-dup by normalised e-mail and
  canonical phone (`0501234567` vs `+966 50 123 4567`), e-mail-vs-phone conflict sets `review_flag`; `GET
  /platform/leads/match`; requests (one per specialty, repeat = event), demos (state machine, moves lead to
  demo_scheduled); merge; erase (step-up, owner; personal fields gone, counts kept, never matched again, excluded from
  CSV); anonymisation after `LEAD_RETENTION_MONTHS` without activity for unconverted leads and the 30-day due list;
  convert links the organisation (trial / won); trial clinic without a lead creates one; CSV formula guard; matrix rows.
- [X] T096 [US12] `server/src/shared/lead-status.ts` and `server/src/modules/lead/` (repository, service with
  `submit()` for console and future 029 use, merge, erase, anonymise, events, requests, demos, export via
  `shared/csv.ts toCsv`), routes per contracts/platform-api.md; route-fixture rows.
- [X] T097 [US12] Conversion: `provisionTenant` accepts `lead_id` (link + status) and creates a `trial` lead when a trial
  clinic has none; activation (US6) moves a linked lead to *won*; anonymisation + due list run from
  `trial.service.runDaily`.
- [X] T098 [US12] Progress notices: `POST /platform/specialties/:id/notify-requesters` (beta / available only) e-mails
  requesters with `notify_on_progress` and an unwithdrawn progress consent, text includes the "reply stop or contact
  support" line; withdrawal recorded by PATCH on the lead.
- [X] T099 [P] [US12] Console `admin/src/pages/Leads.tsx` (search, filters, review flag, *Export* with step-up),
  `LeadNew.tsx` (live duplicate check via `/leads/match`, lawful basis, origin, consents), `Lead.tsx` (status
  stepper, timeline, notes / calls, requests, demos, WhatsApp click-to-chat link, assign, merge, convert → pre-filled
  `TenantCreate`, erase with step-up); `admin/src/api/leads.ts`; locales; tests.

---

## Phase 15: User Story 13 — Specialty demand and the funnel (P3)

**Goal**: FR-060–FR-062, §26 G11–G12. **Independent test**: leads for two specialties are counted and ranked; the
funnel shows the biggest drop.

- [X] T100 [P] [US13] Tests `server/tests/leads/demand.test.ts`: counts equal raw counts (reconciliation), 30-day vs
  total, qualified, design partners, countries, trend, score with weights 35 / 25 / 20 / 10 / 10 and scaling, unrated
  marked; free-text mapping moves the count; funnel counts, conversions, biggest drop, filters.
- [X] T101 [US13] `server/src/modules/lead/lead.demand.ts` + `lead.funnel.ts` (tagged `$queryRaw` on the bypass
  client), routes `GET /platform/specialty-demand`, `GET /platform/funnel`, `POST /platform/specialty-requests/:id/map`;
  route-fixture rows.
- [X] T102 [P] [US13] Console `admin/src/pages/Demand.tsx` (table, drill-down to leads, free-text list with *Map*),
  `admin/src/pages/Funnel.tsx` (steps, conversions, highlighted drop, filters), overview tiles "new leads this week",
  "leads due for anonymisation"; locales; tests.

---

## Phase 16: User Story 14 — Announcements to clinics (P3)

**Goal**: FR-063–FR-064, §25 P55–P56. **Independent test**: a maintenance notice for all clinics appears in every bell
in each user's language during its window.

- [X] T103 [P] [US14] Tests `server/tests/announcements/announcements.test.ts`: CRUD + end (window validation),
  audience matching (all / plan / specialty / organisation), roles (owners_admins), bell items in the reader's language,
  dismiss (only dismissible, matching), critical in `GET /auth/status`, clinic outside the audience sees nothing,
  matrix rows.
- [X] T104 [US14] `server/src/modules/announcement/` (platform routes; `announcement.alerts.ts` registers the alert
  source; `AlertItem` gains already-translated `title` / `body`; `POST /announcements/:id/dismiss`; `/auth/status`
  critical list; per-organisation cache with version key); CONTRACT / ROUTES / route-fixture rows.
- [X] T105 [P] [US14] Client `client/src/layout/AlertsBell.tsx` announcement items + *Dismiss*,
  `TenantStatusBanner.tsx` critical announcements; locales; tests.
- [X] T106 [P] [US14] Console `admin/src/pages/Announcements.tsx` (list with scheduled / live / ended, editor with
  both languages and preview, audience pickers, *End*); `admin/src/api/announcements.ts`; navigation *Platform*;
  locales; tests.

---

## Phase 17: Polish & cross-cutting

- [X] T107 Extend `server/tests/platform/no-patient-data.test.ts` to every new platform route; extend
  `server/tests/isolation/tenant-routes.test.ts` with every new or changed clinic route (`/plan`, `/support-access*`,
  `/users/*/factor*`, `/specialties/mine`, `/announcements/:id/dismiss`, guarded creations).
- [X] T108 [P] E2E `e2e/support-session.spec.ts` (console start → clinic banner → refused save → Owner ends) and
  `e2e/entitlements.spec.ts` (perio off → read-only notice; limit refusal toast); `e2e/critical-path.spec.ts` handles the
  Owner's second-factor set-up step.
  > **Amended 2026-11-06 (DOC-02):** these specs were written, not run, and matched no Playwright project until `f70bc75` (2026-10-20) added the `platform` project (`e2e/playwright.config.ts:51-52`); the first recorded green run of `support-session.spec.ts` and `entitlements.spec.ts` is `specs/044-launch-blockers/evidence/e2e-run.txt` (2026-10-27).
- [X] T109 (E2E written but not run — see quickstart.md) Full verification: server suite (as `clinic_app`), client 4 shards, admin tests, lints, typechecks, builds,
  `client` bundle check, E2E; record results in `quickstart.md`.
  > **Amended 2026-11-06 (DOC-02):** the E2E part of this verification was first run green on 2026-10-27, after `f70bc75` wired the specs into Playwright: `specs/044-launch-blockers/evidence/e2e-run.txt` (10 passed, including the entitlements and support-session specs).
- [X] T110 [P] Docs: `docs/operations/support.md` (support sessions, factor-reset identity check, lead erasure
  requests), `docs/operations/first-day-setup.md` (Owner second factor), `docs/operations/go-live-checklist.md` (RLS
  roles verified, passkeys for operators).
- [X] T111 Docs and roadmap: tick Phase 8 items of `phases.md` (028 ones) honestly; `docs/status-report.md` session
  hand-off; `specs/README.md` row 028 (and 027 merged); root `README.md`; `CLAUDE.md` project structure (028 modules,
  RLS, roles, new commands `npm run db:roles`, `trials-tick`, `rls-check`); 029 backlog prompt note (one-click
  unsubscribe link, public lead endpoints call `leadService.submit`).
- [X] T112 Quickstart walk (as far as possible without the owner): steps 1–10 of `quickstart.md` against the dev
  servers; record outcomes; list what the owner must walk.
- [X] T113 Commit, merge `028-platform-commerce-growth` into `master` with `--no-ff`, push `master` and the branch
  (CLAUDE.md finishing rule).

---

## Dependencies & order

- Setup (T001–T007) → Foundational (T008–T017) → **US1 RLS (T018–T028)** → every other story (they add tables and
  queries that must run under RLS from the start).
- US2 entitlements → US3 plans (assigning a plan changes entitlements) → US4 limits (plan limits) → US5 flags (share the
  Features tab) → US6 trials (plans, status).
- US7 MFA depends only on Foundational (T014) and US1.
- US8 → US9 (full sessions extend the session flow); US8 needs US7's challenge store only indirectly (none).
- US10 depends on Foundational (T014 challenge) only.
- US11 → US12 (requests reference specialties; notify requesters) → US13 (demand reads leads).
- US14 depends on US3 (plan audience) and US11 (specialty audience) for matching, otherwise independent.
- Polish after all stories.

## Parallel examples

- Foundational: T011, T012, T013, T014, T015, T017 in parallel after T008–T010.
- US1: T018, T019, T020 (tests) in parallel; T028 docs alongside T026.
- US4: T044, T045 tests; T052, T053 client while T054 console.
- US7: T064, T065 tests; T070, T071 after T066–T068.
- US11–US14 console pages (T094, T099, T102, T106) can be built in parallel once their APIs exist.

## Implementation strategy

MVP = US1 (database-enforced isolation) — the prerequisite for a second paying clinic (027 P1). Then the commercial
core US2–US6 (entitlements, plans, limits, flags, trials), then security (US7 staff factor, US10 passkeys), support
(US8–US9), growth (US11–US13) and announcements (US14). Each phase ends with its story's tests green and the full
server suite green as `clinic_app`.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001–FR-006 | T004–T006, T018–T028 |
| FR-007–FR-013 | T011, T029–T038 |
| FR-014–FR-017 | T010, T039–T043 |
| FR-018–FR-023 | T044–T054 |
| FR-024–FR-025 | T055–T058 |
| FR-026–FR-030 | T059–T063 |
| FR-031–FR-035 | T014, T064–T071 |
| FR-036, FR-037a, FR-038–FR-042 | T072–T082 |
| FR-037 | T083–T086 |
| FR-043–FR-044a | T087–T090 |
| FR-045–FR-050 | T010, T091–T094, T098 |
| FR-051–FR-059 | T095–T099 |
| FR-060–FR-062 | T100–T102 |
| FR-063–FR-064 | T103–T106 |
| FR-065–FR-067 | T012, T013, T017 and the route-fixture rows of each story |
| FR-068 | T030, T031, T107 |
| FR-069 | T107 |
| FR-070 | T003, T016 and per-story locale work |
| SC-001 | T018, T019 · SC-002 T030, T031 · SC-003 T044 · SC-004 T062 · SC-005 T064 · SC-006 T073, T083 · SC-007 T073 · SC-008 T095 · SC-009 T100 · SC-010 T103 · SC-011 T027 |
