# Tasks: Foundation Hardening

**Input**: Design documents from `/specs/001-foundation-hardening/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R15), data-model.md, contracts/ (api-envelope, endpoints, ui-controls), quickstart.md

**Tests**: REQUIRED — spec FR-022…FR-025 and constitution IX mandate an automated harness with ≥1 suite per existing module. Test tasks are listed per story and should be written first (red) then made green.

**Organization**: Tasks are grouped by user story. Paths are relative to the repository root (`server/…`, `client/…`). All commands run in PowerShell from the named workspace.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 DB history · US2 envelope & access · US3 test harness · US4 Arabic parity · US5 controls · US6 config & layering

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dependencies, scripts, environment files and tool configuration every story relies on.

- [X] T001 Update `server/package.json`: move `express`, `cors`, `dotenv`, `bcryptjs`, `jsonwebtoken` from `devDependencies` to `dependencies`; remove `ts-node-dev`; add devDeps `jest`, `ts-jest`, `@types/jest`, `supertest`, `@types/supertest`, `oxlint`; replace scripts with `dev`, `build`, `start`, `lint` (`oxlint src`), `test` (`jest --runInBand`), `test:watch`, `prisma:generate`, `prisma:migrate` (`prisma migrate dev`), `prisma:deploy` (`prisma migrate deploy`), `prisma:baseline` (`prisma migrate resolve --applied 0_init`), `seed` (`tsx scripts/seed.ts`); **delete** `prisma:push`; add `"prisma": { "seed": "tsx scripts/seed.ts" }`; run `npm install` (R13, FR-014)
- [X] T002 [P] Update `client/package.json`: add devDeps `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `@vitest/coverage-v8`; add scripts `test` (`vitest run`), `test:watch` (`vitest`); run `npm install` (R9, R13)
- [X] T003 [P] Create `server/.env.example` listing every Appendix B key with empty values plus `DATABASE_URL=` and a comment that `JWT_SECRET` is mandatory (R7)
- [X] T004 [P] Create `server/.env.test` with `NODE_ENV=test`, `PORT=5001`, `DATABASE_URL=postgresql://postgres:mysecretpassword@localhost:5432/clinic_system_test`, `JWT_SECRET=test-secret-not-for-production`, `JWT_EXPIRES_IN=15m`, `REDIS_HOST=localhost`, `REDIS_PORT=6379` (R8) (amended 2026-11-06, DOC-02: the port is now 5433 - `server/.env.test`, `docker-compose.yml:12`)
- [X] T005 [P] Create `client/.env.example` with `VITE_API_URL=http://localhost:5000/api/v1` (R10)
- [X] T006 [P] Create `server/tsconfig.test.json` extending `./tsconfig.json` with `rootDir: "."`, `include: ["src/**/*", "tests/**/*"]`, `types: ["jest", "node"]` (R8)
- [X] T007 [P] Create `server/jest.config.ts`: `preset: 'ts-jest'`, `testEnvironment: 'node'`, `roots: ['<rootDir>/tests']`, `setupFiles: ['<rootDir>/tests/setup/env.ts']`, `globalSetup: '<rootDir>/tests/setup/global-setup.ts'`, `transform` using `tsconfig.test.json`, `testTimeout: 20000` (R8)
- [X] T008 [P] Create `client/vitest.config.ts` merging `vite.config.ts` with `test: { environment: 'jsdom', globals: true, setupFiles: ['src/test/setup.ts'], css: false }` (R9)
- [X] T009 [P] Create `server/.oxlintrc.json` (plugins `typescript`; rule `no-unused-vars: warn`) so `npm run lint` passes on the current tree (R13)
- [X] T010 Add `server/.env.example`, `client/.env.example`, `server/.env.test` to git (the root `.gitignore` rule `.env` matches that exact name only, so no change is needed)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared server primitives (errors, env, validation, guards), locale key scaffolding, shared client API client and both test bootstraps. No story can be verified without these.

**⚠️ CRITICAL**: Complete before any user story phase.

- [X] T011 Create `server/src/config/env.ts`: read `process.env` once (after `dotenv.config()`), export typed `env` with `NODE_ENV` (default `development`), `PORT` (default 5000), `DATABASE_URL` (required), `JWT_SECRET` (required — throw `Error('JWT_SECRET is required')`), `JWT_EXPIRES_IN` (default `15m`), `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD`; export `isDevelopment`, `isTest` (R7)
- [X] T012 [P] Create `server/src/shared/errors.ts`: `class AppError extends Error { status: number; messageKey: string; details?: unknown }` + factories `notFound(key='errors.not_found')`, `unauthorized()`, `forbidden()`, `conflict(key='errors.conflict')`, `badRequest(key, details?)` exactly as data-model §6 (R5)
- [X] T013 [P] Create `server/src/shared/guards.ts` exporting `denyAll` middleware → `errorResponse(res, 403, 'errors.forbidden')` (R6)
- [X] T014 [P] Create `server/src/shared/validation.ts` with reusable `express-validator` chains: `uuidParam(name='id')`, `pagination()` (`skip` int ≥0, `take` int 1–100), `enumIn(field, values: readonly string[])`, `optionalString(field, max)`, `phone(field)` (`^\+?[0-9]{8,15}$`), `strongPassword(field)` (min 8, `[a-z]`, `[A-Z]`, `[0-9]`); every `.withMessage()` receives `{ key: 'validation.<rule>', field }` (R4, data-model §4)
- [X] T015 Create `server/src/middleware/validate.middleware.ts` exporting `validateRequest`: on errors build `[{ field: e.path, message: req.t(msg.key, { field: req.t('fields.'+msg.field, { defaultValue: msg.field }) }) }]` and return `errorResponse(res, 400, 'errors.validation_error', fields)`; remove `validateRequest` from `error.middleware.ts` (R4, FR-007)
- [X] T016 Type `server/src/utils/response.ts` (`Response`, generic `T` for data, `ErrorDetails = unknown`), keep the exported signatures unchanged; export `type ApiEnvelope<T>` (contracts/api-envelope.md)
- [X] T017 Add server locale keys to `server/src/config/locales/en/translation.json` **and** `ar/translation.json`: `errors.{not_found,conflict,invalid_json,invalid_reference,route_not_found}`, `validation.{required,invalid_email,invalid_uuid,invalid_date,min_length,invalid_value,password_weak,phone_format,future_date}`, `fields.*` for every field in data-model §4 (`email`, `password`, `newPassword`, `token`, `name`, `name_ar`, `code`, `phone`, `website`, `tax_id`, `license_number`, `currency`, `timezone`, `locale`, `status`, `organization_id`, `branch_id`, `country`, `is_main`, `first_name`, `last_name`, `first_name_ar`, `last_name_ar`, `is_provider`, `specialty`, `slug`, `description`, `date_of_birth`, `gender`, `blood_type`, `referral_source`, `national_id`, `preferred_language`, `allergies`, `chronic_conditions`, `current_medications`, `tags`, `q`, `skip`, `take`, `id`) (R4, R12)
- [X] T018 [P] Create `server/tests/setup/env.ts` (loads `.env.test` via `dotenv`; throws if `DATABASE_URL` does not match `/_test(\?|$)/` — FR-024) and `server/tests/setup/global-setup.ts` (connect to the `postgres` maintenance DB, `CREATE DATABASE clinic_system_test` if missing via `$executeRawUnsafe`, then `execSync('npx prisma migrate deploy')` with the test URL) (R8)
- [X] T019 [P] Create `server/tests/setup/db.ts` exporting `prisma` (test client) and `resetDb()` (`TRUNCATE` all public tables `RESTART IDENTITY CASCADE`), and `server/tests/setup/auth.ts` exporting `seedOrgBranchAdmin()` (creates org, branch, role, active user with bcrypt hash) and `loginAs(app, email, password)` returning the bearer token via `POST /api/v1/auth/login` (R8)
- [X] T020 [P] Create `client/src/api/client.ts`: axios instance with `baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api/v1'`; `setTokenGetter(fn)`; request interceptor sets `Accept-Language` from `i18n.language` and `Authorization: Bearer <token>` when a token exists; response interceptor unwraps `{status,data}` envelopes and rejects with `ApiError { status, message, fieldErrors }` (built from `error[]`), falling back to `t('errors.network')` when no response (R10, data-model §7)
- [X] T021 [P] Create `client/src/test/setup.ts`: `import '@testing-library/jest-dom/vitest'`; init a test i18next instance (`initReactI18next`, resources imported from `../../public/locales/{en,ar}/translation.json`, `lng: 'en'`, `fallbackLng: 'en'`); export `switchLanguage(lng)` helper (R9)
- [X] T022 Add client locale keys to `client/public/locales/en/translation.json` **and** `ar/translation.json`: `common.{app_name,refresh_page,language}`, `errors.{something_went_wrong,unexpected,network,validation_failed}` (R12)

**Checkpoint**: `npm run build` passes in both workspaces; `npx tsc -p tsconfig.test.json --noEmit` compiles the server test bootstrap; `npm test` in client boots jsdom (0 suites yet). **Note**: the server global setup runs `prisma migrate deploy`, so `npm test` on the server is first meaningful after T027 (US1) creates the migrations — do not treat a failing `migrate deploy` before T027 as a defect.

---

## Phase 3: User Story 1 — Reproducible database from recorded history (Priority: P1) 🎯 MVP

**Goal**: Versioned migration history (`0_init` exact baseline + `typed_enums`), adoption of existing DBs without data loss, `db push` removed, idempotent seed.

**Independent Test**: quickstart §1 and §2 — fresh DB reaches the schema via `migrate deploy` with "No difference detected"; existing DB is baselined with `prisma:baseline` and keeps its rows; a bad enum value aborts `typed_enums` with the offending row listed.

### Tests for User Story 1

- [X] T023 [P] [US1] Create `server/tests/architecture/migrations.test.ts`: asserts `prisma/migrations/migration_lock.toml` exists, a `0_init` folder exists, at least one `*_typed_enums` folder exists, and `package.json` has no `prisma:push` script (FR-001, FR-004)
- [X] T024 [P] [US1] Create `server/tests/modules/enums.test.ts`: after `resetDb()`, inserting a `Patient` with `gender = 'unknown'` via `$executeRawUnsafe` rejects with a Postgres enum error; inserting `'male'` succeeds; same pattern for `Organization.status = 'bogus'` (SC-010)

### Implementation for User Story 1

- [X] T025 [US1] Generate the baseline: from `server/`, `npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/0_init/migration.sql` (create folder first) and create `prisma/migrations/migration_lock.toml` with `provider = "postgresql"`; verify the SQL creates exactly the 10 current tables (R1, FR-005)
- [X] T026 [US1] Edit `server/prisma/schema.prisma`: add enums `OrganizationStatus { active suspended }`, `BranchStatus { active inactive }`, `UserStatus { active inactive suspended }`, `PatientStatus { active inactive deceased }`, `Gender { male female other }`, `BloodType { A_POS @map("A+") A_NEG @map("A-") B_POS @map("B+") B_NEG @map("B-") AB_POS @map("AB+") AB_NEG @map("AB-") O_POS @map("O+") O_NEG @map("O-") }`, `ReferralSource { walk_in social_media referral insurance advertising other }`; change `Organization.status`, `Branch.status`, `User.status`, `Patient.status` to the enums keeping `@default(active)`; change `Patient.gender`, `Patient.blood_type`, `Patient.referral_source` to optional enums; leave `Room`, `Service`, `Appointment` untouched (R2, data-model §3)
- [X] T027 [US1] Baseline the local dev DB (`npm run prisma:baseline`), then `npx prisma migrate dev --create-only --name typed_enums`; hand-edit `server/prisma/migrations/<ts>_typed_enums/migration.sql` so each of the 7 columns follows data-model §3 steps 1–4 (guard `DO $$ … RAISE EXCEPTION 'Invalid <Table>.<col> values: %' … $$`, `DROP DEFAULT`, `ALTER COLUMN … TYPE … USING (…::text::"<Enum>")`, `SET DEFAULT`); apply with `npx prisma migrate dev`; run `npm run prisma:generate` (R2, FR-005a)
- [X] T028 [P] [US1] Create `server/src/modules/organization/organization.constants.ts` (`ORGANIZATION_STATUSES = Object.values($Enums.OrganizationStatus)`), `branch/branch.constants.ts` (`BRANCH_STATUSES`), `user/user.constants.ts` (`USER_STATUSES`), `patient/patient.constants.ts` (`PATIENT_STATUSES`, `GENDERS`, `BLOOD_TYPES` as the mapped literals `A+ … O-`, `REFERRAL_SOURCES`) (R2)
- [X] T029 [P] [US1] Rewrite `server/scripts/seed.ts` to be idempotent: `upsert` organization by `name` (`findFirst` + create/update), branch by `{organization_id, code}`, role by `{organization_id, slug}`, admin user by `email`; password from `process.env.SEED_ADMIN_PASSWORD ?? 'password123'`; print a one-line summary (R14)
- [X] T030 [US1] Delete `server/scripts/test-api.ts` (stale smoke script superseded by the Jest suites) and remove its mention from `CLAUDE.md` Project structure

**Checkpoint**: quickstart §1 (fresh + existing DB) and §2 pass; T023/T024 green.

---

## Phase 4: User Story 2 — Every API answer speaks the same language (Priority: P1)

**Goal**: Every response (middleware included) uses the envelope with localised messages; validators on every write; `AppError` in services; `POST /organizations` → 403 for all; repository layer per module (needed so services can throw `AppError` without Prisma leakage — also satisfies US6 FR-012/013).

**Independent Test**: quickstart §3 — four-mode probe of every endpoint returns the envelope in `ar`/`en`; org creation → 403; unknown route → 404 envelope; production 500 hides internals.

### Tests for User Story 2

- [X] T031 [P] [US2] Create `server/tests/architecture/envelope.test.ts`: scans `server/src/**/*.ts` and fails on `res.json(` / `res.send(` / `res.status(` outside `src/utils/response.ts` (FR-006)
- [X] T032 [P] [US2] Create `server/tests/modules/auth.test.ts`: login ok → 200 envelope with `data.token`; wrong password → 401 `errors.invalid_credentials`; inactive user → 403 `errors.account_inactive`; empty body → 400 with `error[]` containing `email` and `password`; with `Accept-Language: ar` the messages are the `ar` catalogue strings; `GET /api/v1/patients` without token → 401 envelope; malformed token → 401
- [X] T033 [P] [US2] Create `server/tests/modules/organization.test.ts`: anonymous `POST` → 401; authenticated `POST` → 403 `errors.forbidden` (Q2); `GET /:id` ok; `GET /:id` invalid UUID → 400 field `id`; unknown id → 404; `PUT` with `status: 'bogus'` → 400 field `status`; `PUT` valid → 200
- [X] T034 [P] [US2] Create `server/tests/modules/branch.test.ts`: `POST` missing `code` → 400; duplicate `{organization_id, code}` → 409 `errors.conflict`; list/get/update; `DELETE` → `status = inactive`
- [X] T035 [P] [US2] Create `server/tests/modules/user.test.ts`: weak password → 400 `validation.password_weak`; duplicate email → 409; response never contains `password_hash`; `DELETE` → inactive
- [X] T036 [P] [US2] Create `server/tests/modules/role.test.ts`: bad `slug` → 400; `DELETE` on `is_system` role → 409; `PUT` changing `slug` of an `is_system` role → 409 `errors.system_role_locked` (same role with unchanged slug → 200); CRUD happy path
- [X] T037 [P] [US2] Create `server/tests/modules/patient.test.ts`: create ok (P-00001 number); missing `phone` → 400 field `phone` with `ar` message when requested; `gender: 'Male'` → 400 field `gender`; `date_of_birth` in future → 400; search/get/update; `DELETE` → inactive; `GET /api/v1/nope` → 404 `errors.route_not_found`; `GET /health` → success envelope
- [X] T038 [P] [US2] Create `server/tests/middleware/error.test.ts`: mount a throwaway route that throws `new Error('boom')` on a test app; with `NODE_ENV=production` the 500 body has no `error` key; with `development` it has a stack; malformed JSON body → 400 `errors.invalid_json`
- [X] T038a [P] [US2] Create `server/tests/architecture/auth-matrix.test.ts`: enumerate every registered route by walking `app.router.stack` (Express 5) into `[method, path]` pairs; for each pair **not** in the public allow-list (`POST /api/v1/auth/{login,refresh,forgot-password,reset-password}`, `GET /health`) send the request without a token and assert `401` with `status: "error"` and `message` equal to the `en` catalogue value of `errors.unauthorized`; also assert the enumerated set contains every route listed in `contracts/endpoints.md` (SC-002, SC-003)

### Implementation for User Story 2 — shared

- [X] T039 [US2] Rewrite `server/src/middleware/error.middleware.ts` `errorHandler` per R5: `AppError` → its status/key/details; `Prisma.PrismaClientKnownRequestError` `P2002` → 409 `errors.conflict`, `P2025` → 404 `errors.not_found`, `P2003` → 400 `errors.invalid_reference`; `err.type === 'entity.parse.failed'` → 400 `errors.invalid_json`; else 500 `errors.internal_server_error`; include `err.stack` only when `isDevelopment`; log via `console.error` (Winston arrives in 003); add `notFoundHandler` → 404 `errors.route_not_found`
- [X] T040 [US2] Update `server/src/middleware/auth.middleware.ts`: import `env.JWT_SECRET` (no fallback), all failures → `errorResponse(res, 401, 'errors.unauthorized')`; export `AuthRequest` with `user` typed; update `server/src/middleware/role.middleware.ts` to respond via `errorResponse` (401/403) keeping `requirePermission` as an authenticated pass-through documented for 002 (R6, R7)
- [X] T041 [US2] Update `server/src/app.ts`: `/health` → `successResponse(res, { status: 'ok', timestamp: new Date().toISOString() })`; register `notFoundHandler` after routes and before `errorHandler`; update `server/src/server.ts` to import `env` first (fail fast) and use `env.PORT` (R5, R7)

### Implementation for User Story 2 — per module (repository → service → controller → validator → routes)

- [X] T042 [P] [US2] `auth`: create `server/src/modules/auth/auth.repository.ts` (`findUserByEmail`, `updateLastLogin`, `updatePasswordByEmail`); refactor `auth.service.ts` to use it, import `env`, and throw `unauthorized()`-style `AppError`s with keys `errors.invalid_credentials` (401) / `errors.account_inactive` (403); strip `password_hash` from the returned user; rewrite `auth.validator.ts` to chains only (`validateLogin`, `validateResetPassword` using `strongPassword('newPassword')`), remove inline handlers; `auth.routes.ts` → `validateX, validateRequest, controller`
- [X] T043 [P] [US2] `organization`: create `organization.repository.ts` (`findById`, `update`), `organization.service.ts` (`getOrganization` → `notFound('errors.organization_not_found')`, `updateOrganization` with allow-list of data-model §4 fields), `organization.validator.ts` (`validateUpdateOrganization`, `uuidParam`), refactor `organization.controller.ts` to call the service; `organization.routes.ts`: `POST / → authenticate, denyAll`; `GET/PUT /:id → authenticate, uuidParam, validateRequest, …` (R6)
- [X] T044 [P] [US2] `branch`: create `branch.repository.ts` (`create`, `findMany(organization_id)`, `findById`, `update`, `softDelete`, `findByOrgAndCode`), `branch.service.ts` (`createBranch` → `conflict('errors.branch_code_taken')` on duplicate code; `getBranch` → `notFound('errors.branch_not_found')`), `branch.validator.ts` per data-model §4 (`enumIn('status', BRANCH_STATUSES)`), refactor controller, wire routes with validators + `validateRequest`
- [X] T045 [P] [US2] `user`: create `user.repository.ts` (`create`, `findMany`, `findById`, `update`, `softDelete`, `findByEmail`) with a shared `USER_PUBLIC_SELECT` (no `password_hash`), `user.service.ts` (hashing via bcryptjs, `conflict('errors.email_taken')`, `notFound('errors.user_not_found')`), `user.validator.ts` (`strongPassword('password')`, `enumIn('status', USER_STATUSES)`, allow-list), refactor controller, wire routes
- [X] T046 [P] [US2] `role`: create `role.repository.ts` (`create`, `findMany(organization_id)`, `findById`, `update`, `delete`), `role.service.ts` (`deleteRole` → `conflict('errors.system_role_locked')` when `is_system`; `updateRole` → same conflict when `is_system` and the request changes `slug`; `notFound('errors.role_not_found')`), `role.validator.ts` (`slug` matches `^[a-z0-9_]+$`, `name` 1–100), refactor controller, wire routes
- [X] T047 [P] [US2] `patient`: create `patient.repository.ts` (`countByBranch`, `create`, `findMany(branch_id, skip, take)`, `findById`, `update`, `softDelete`, `search(branch_id, q)`), refactor `patient.service.ts` to use it and throw `notFound('errors.patient_not_found')`; rewrite `patient.validator.ts` per data-model §4 (`phone()`, `enumIn` for `gender`/`blood_type`/`referral_source`, `date_of_birth` ISO & not future → `validation.future_date`, `preferred_language` in `en|ar`, array fields `isArray` of strings, `pagination()`, `q` 1–100) with an allow-list; controller uses `AuthRequest`; routes wire `validateRequest` (already partially present)
- [X] T048 [US2] Add the new message keys used above to both server catalogues: `errors.{branch_code_taken,email_taken,system_role_locked,role_not_found}` and confirm every key referenced in `src/**` exists in `en` and `ar` (grep `t\('|'errors\.|'messages\.|'validation\.`)

**Checkpoint**: T031–T038 green; quickstart §3 manual probe matches contracts/endpoints.md.

---

## Phase 5: User Story 3 — A safety net before every change (Priority: P2)

**Goal**: One command per workspace runs all checks; isolation guard; regression coverage for every existing user flow; harness documented.

**Independent Test**: quickstart §4 — `npm test` green in both workspaces on a clean checkout; dev DB row counts unchanged; pointing `.env.test` at the dev DB aborts the run; removing the phone rule fails a named test.

### Tests for User Story 3

- [X] T049 [P] [US3] Create `server/tests/config/env.test.ts`: inside `jest.isolateModules`, delete `process.env.JWT_SECRET` and `require('../../src/config/env')` → expect it to throw `JWT_SECRET is required`; restore the variable afterwards (R7)
- [X] T050 [P] [US3] Create `server/tests/setup/isolation.test.ts`: importing `tests/setup/env` with `DATABASE_URL` set to `…/clinic_system` (no `_test`) throws (FR-024)
- [X] T051 [P] [US3] Create `client/src/test/pages/Login.test.tsx`: renders with `en` and `ar`; submitting calls mocked `api/auth.login`; an `ApiError` with `message` shows the `Alert` text; success calls `AuthContext.login` and navigates (FR-023, FR-025)
- [X] T052 [P] [US3] Create `client/src/test/api/client.test.ts`: request interceptor sets `Accept-Language` and `Authorization`; envelope `{status:'success',data}` is unwrapped; a 400 validation envelope becomes `ApiError` with `fieldErrors.phone` (FR-016)
- [X] T052a [P] [US3] Create `client/src/test/pages/PatientsList.test.tsx` (mocked `api/patients.list`/`search` → rows render; empty → `patients.no_patients`; search `Input` triggers `search`) and `client/src/test/pages/PatientProfile.test.tsx` (mocked `api/patients.get` → demographics, tags and recent appointments render; 404 `ApiError` → `patient_profile.not_found`) as regression smoke tests for the existing flows (FR-025, SC-009)

### Implementation for User Story 3

- [X] T053 [US3] Make each module suite (T032–T037) call `resetDb()` + `seedOrgBranchAdmin()` in `beforeEach`/`beforeAll` consistently; ensure `jest --runInBand` completes < 2 min locally; add `server/tests/README.md` describing the test DB, `resetDb`, and how to run a single suite (R8, SC-004)
- [X] T054 [P] [US3] Create `client/src/test/mocks/api.ts` with `vi.mock` helpers for `../api/auth`, `../api/patients`, `../api/users`, `../api/organizations` returning envelope-shaped promises, plus `makeApiError(status, message, fieldErrors)` (R9)
- [X] T055 [US3] Add the `test` step to `docs/workflow.md` §2 step 6 ("tests green: `npm test` in server and client") and to `CLAUDE.md` Commands block (`npm test` for both workspaces; `npm run prisma:baseline`; `npm run seed`); remove `npm run prisma:push` mention

**Checkpoint**: quickstart §4 passes including both negatives.

---

## Phase 6: User Story 4 — Arabic staff never see English (Priority: P2)

**Goal**: `en`/`ar` key parity in both workspaces enforced by tests; server validation messages localised (done structurally in T015/T017); `ErrorBoundary` and layout strings localised.

**Independent Test**: quickstart §5 — parity tests pass and fail when a key is removed; Arabic walkthrough shows no English in validation messages or the error screen.

### Tests for User Story 4

- [X] T056 [P] [US4] Create `server/tests/locales/parity.test.ts`: flatten `src/config/locales/en/translation.json` and `ar/translation.json`; assert identical key sets both ways; on failure print the missing keys (FR-019, FR-021)
- [X] T057 [P] [US4] Create `client/src/test/locales.test.ts`: same parity assertion for `public/locales/{en,ar}/translation.json`; plus assert every `t('…')` literal key found by regex in `src/**/*.tsx` exists in `en` (FR-019, FR-021)
- [X] T058 [P] [US4] Create `client/src/test/components/ErrorBoundary.test.tsx`: a child that throws renders the boundary with `ar` texts when language is `ar` and a `Button` (FR-018)

### Implementation for User Story 4

- [X] T059 [P] [US4] Translate the `appointments`, `users`, `roles`, `settings` groups into `client/public/locales/ar/translation.json` (mirror every key of `en`) (spec Assumption; FR-019)
- [X] T060 [P] [US4] Localise `client/src/components/ErrorBoundary.tsx`: split into class `ErrorBoundaryInner` (props `t`) wrapped by a function component using `useTranslation`; texts `errors.something_went_wrong`, `errors.unexpected`, `common.refresh_page`; use `Alert` + `Button` (depends on T063/T064 for the primitives — coordinate with US5) (FR-018)
- [X] T061 [P] [US4] Replace hardcoded `"Clinic System"` in `client/src/layout/MainLayout.tsx` with `t('common.app_name')`; replace fallback English strings in `Login.tsx` (`'Failed…'`) and `AddPatient.tsx` (`'Failed to create patient'`) with `t('errors.unexpected')`
- [X] T062 [US4] Verify server-side: every `.withMessage` in `src/modules/**/*.validator.ts` and `src/shared/validation.ts` uses `{ key, field }` (no English literals) — add an assertion to `server/tests/architecture/envelope.test.ts` scanning validators for `withMessage('` (FR-020)

**Checkpoint**: quickstart §5 passes; both parity tests green.

---

## Phase 7: User Story 5 — One consistent set of controls (Priority: P3)

**Goal**: `Select` and `Alert` primitives; zero raw form/button tags in pages/layout; inline field errors + summary banner on every form (Q3).

**Independent Test**: quickstart §6 — `design-system.test.ts` passes and fails on an injected raw tag; Add Patient gender `Select` works in Arabic; multi-field server errors appear inline plus banner.

### Tests for User Story 5

- [X] T063 [P] [US5] Create `client/src/test/ui/Select.test.tsx`: renders label + asterisk when `required`, options, placeholder disabled option, `error` text, calls `onChange`, Arabic label under `ar` (contracts/ui-controls.md)
- [X] T064 [P] [US5] Create `client/src/test/ui/Input.test.tsx` and `client/src/test/ui/Button.test.tsx`: error slot, required marker, `isLoading` disables and shows spinner, variants apply classes
- [X] T065 [P] [US5] Create `client/src/test/design-system.test.ts`: read `src/pages/**/*.tsx`, `src/layout/**/*.tsx`, `src/components/*.tsx` (exclude `components/ui/`) and fail on `/<(input|select|textarea|button)[\s>]/` (SC-006)
- [X] T066 [P] [US5] Create `client/src/test/pages/AddPatient.test.tsx`: mocked `patients.create` rejects with `ApiError(400, 'Validation failed', { phone: 'Phone is required', first_name: '…' })` → both messages render under their controls and the `Alert` shows the summary; valid submit navigates to `/patients/:id` (FR-017a)

### Implementation for User Story 5

- [X] T067 [P] [US5] Create `client/src/components/ui/Select.tsx` per contracts/ui-controls.md (forwardRef, `label`, `error`, `placeholder`, `options`, required asterisk, `setCustomValidity(t('common.required_field'))`, styling identical to `Input`)
- [X] T068 [P] [US5] Create `client/src/components/ui/Alert.tsx` (`variant: 'error' | 'success' | 'info'`, `role="alert"` for error) and add a `useFieldErrors()` hook in `client/src/hooks/useFieldErrors.ts` returning `{ fieldErrors, banner, setFromError(err), clearField(name), reset() }` (contracts/ui-controls.md rules 1–5)
- [X] T069 [US5] Refactor `client/src/pages/AddPatient.tsx`: gender → `Select` with `t('add_patient.male')`/`female`/`other` options (add `add_patient.other` to `en`+`ar`); wire `useFieldErrors` → `error={fieldErrors.first_name}` etc.; banner via `Alert`; clear a field's error on change
- [X] T070 [P] [US5] Refactor `client/src/pages/PatientsList.tsx`: search `<input>` → `Input`; any raw buttons → `Button`
- [X] T071 [P] [US5] Refactor `client/src/pages/AdminUsers.tsx`: raw `<input>`/`<select>` → `Input`/`Select` (status, is_provider); create/edit form uses `useFieldErrors` (weak password shows inline under `password`); buttons → `Button`
- [X] T072 [P] [US5] Refactor `client/src/pages/AdminOrg.tsx`: fields → `Input`, `useFieldErrors` + `Alert` for banner/success
- [X] T073 [P] [US5] Refactor `client/src/layout/MainLayout.tsx`: language toggle and logout `<button>` → `Button variant="secondary"`
- [X] T074 [US5] Refactor `client/src/pages/Login.tsx`: `Alert` for banner; inline `email`/`password` errors via `useFieldErrors`

**Checkpoint**: quickstart §6 passes; T063–T066 green.

---

## Phase 8: User Story 6 — Deployable to any host, maintainable by any developer (Priority: P3)

**Goal**: One configured API client used everywhere (no hardcoded URLs); runtime-only install starts; layering enforced by a test.

**Independent Test**: quickstart §7 — build with a custom `VITE_API_URL` contains it and not `localhost:5000`; `npm ci --omit=dev && npm start` serves `/health`; layering test fails on a Prisma import in a service.

### Tests for User Story 6

- [X] T075 [P] [US6] Create `server/tests/architecture/layering.test.ts`: scan `src/**/*.ts`; fail if `config/db` or `@prisma/client` is imported outside `src/config/db.ts`, `src/modules/**/*.repository.ts`, `src/middleware/error.middleware.ts` (Prisma error types only); fail if any `src/modules/<m>/` lacks `routes`, `controller`, `service`, `repository`, `validator` files (FR-012, FR-013)
- [X] T076 [P] [US6] Create `client/src/test/architecture.test.ts`: fail on `from 'axios'` or `localhost:5000` in `src/**` outside `src/api/client.ts`; fail on `axios.defaults` anywhere (FR-015)

### Implementation for User Story 6

- [X] T077 [P] [US6] Create endpoint helpers `client/src/api/auth.ts` (`login(email,password)`), `client/src/api/patients.ts` (`list`, `search`, `get`, `create`, `update`, `remove`), `client/src/api/users.ts` (`list`, `get`, `create`, `update`, `remove`), `client/src/api/organizations.ts` (`get`, `update`) — thin wrappers over `client.ts` returning `data` (R10)
- [X] T078 [US6] Refactor `client/src/context/AuthContext.tsx`: remove `axios` import and `axios.defaults` mutations; call `setTokenGetter(() => tokenRef.current)` from `api/client`; keep localStorage behaviour
- [X] T079 [US6] Refactor `client/src/App.tsx`: remove both axios `useEffect`s (interceptors now live in `api/client.ts`); keep routes
- [X] T080 [P] [US6] Replace `axios` + `API_URL` usage with the `api/*` helpers in `Login.tsx`, `PatientsList.tsx`, `AddPatient.tsx`, `PatientProfile.tsx`, `AdminUsers.tsx`, `AdminOrg.tsx` (coordinate with US5 edits of the same files — do US5 first or in the same commit)
- [X] T081 [US6] Verify production start: from `server/`, `Remove-Item -Recurse node_modules; npm ci --omit=dev; npm run build; npm start` answers `GET /health`; then `npm ci` to restore (SC-008); record result in PR description

**Checkpoint**: quickstart §7 passes; T075/T076 green.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T082 Run the full quickstart §1–§8 walkthrough on a clean checkout; fix anything that deviates from contracts/*.md
- [X] T083 [P] Run `npm run lint` in `server/` (`.oxlintrc.json`) and `client/` (`.oxlintrc.json`) and resolve warnings introduced by this feature
- [X] T084 [P] Update `phases.md`: tick "Test harness", remove/adjust the ⚠ notes on "PostgreSQL schema + migrations", "Organization & Branch CRUD", "Error handling & validation framework", "Localization infrastructure", "Design system components", "Standardized API response wrapper"; add a ⚠ line "Table names PascalCase — rename deferred to 002" (constitution II)
- [X] T085 [P] Amend `.specify/memory/constitution.md` Known drift: remove retired items, add "tables PascalCase singular (Appendix A wants snake_case plural) — rename in 002", bump version to 1.0.1 (PATCH) and Last Amended date
- [X] T086 [P] Update `CLAUDE.md` Project structure/Commands to reflect `repository.ts` files, `shared/`, `tests/`, `api/`, `hooks/`, and the migration commands; update `specs/README.md` row 001 status
- [X] T087 Final review: `git log` shows conventional commits per task group; open PR `001-foundation-hardening → master` whose description contains the `specs/001-foundation-hardening/quickstart.md` results table

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)** → stories.
- **US1 (Phase 3)** must precede **US2 (Phase 4)**: validators/constants (T028) depend on generated enums (T026/T027); test DB setup (T018) runs `migrate deploy` and therefore needs T025/T027.
- **US2 (Phase 4)** must precede **US3 (Phase 5)** module suites being green (they test US2 behaviour) — but the suites can be *written* in parallel with US2 (red first).
- **US4 (Phase 6)**, **US5 (Phase 7)**, **US6 (Phase 8)** are independent of each other after Phase 2, with two file-level couplings: T060 needs `Alert`/`Button` (T067/T068), and T080 touches the same page files as T069–T074 — do US5 before US6 page edits or land them in one commit.
- **Polish (Phase 9)** after all stories.

### Within Each Story

Tests first (red) → shared primitives → per-module/per-page work (parallel `[P]`) → checkpoint.

### Parallel Opportunities

- Phase 1: T002–T009 all parallel after T001.
- Phase 2: T012–T014, T018–T021 parallel; T015 after T014; T017/T022 anytime.
- US2: T042–T047 (six modules) fully parallel once T039–T041 land; T031–T038 parallel with each other.
- US5: T067/T068 first, then T069–T074 parallel.
- US6: T077 parallel with tests; T080 after T077.

---

## Parallel Example: User Story 2 (six modules)

```text
# After T039–T041:
Task: "auth repository/service/validator refactor (T042)"
Task: "organization repository/service/validator + denyAll (T043)"
Task: "branch … (T044)"
Task: "user … (T045)"
Task: "role … (T046)"
Task: "patient … (T047)"
# Meanwhile another agent writes T032–T037 suites (red).
```

---

## Implementation Strategy

### MVP First (US1 + US2)

1. Phase 1 → Phase 2.
2. US1: baseline + enums + seed → quickstart §1–§2. **Commit** (`feat(db): baseline migration and typed enums`).
3. US2: shared error/validation path, six module refactors → quickstart §3. **Commit per module**.
4. STOP and validate: every endpoint speaks the envelope; org creation is closed.

### Incremental Delivery

5. US3 (harness green, isolation guard) → **Commit** (`test: add server and client harnesses`).
6. US4 (parity + localisation) → **Commit** (`feat(i18n): ar parity and localised validation`).
7. US5 (Select/Alert, pages) → **Commit** (`feat(ui): Select and Alert primitives; inline field errors`).
8. US6 (api client, layering test, prod install) → **Commit** (`refactor(client): shared API client`).
9. Phase 9 polish, `phases.md`, constitution PATCH → PR.

---

## Notes

- Never run `prisma db push` again; the `prisma:push` script is removed in T001.
- Each `[P]` task touches distinct files; where two stories edit the same page (US5/US6) land them together.
- Every new translation key goes into `en` **and** `ar` in the same commit (constitution III).
- Commit after each task group with Conventional Commits; the `git` extension's auto-commit is off.
