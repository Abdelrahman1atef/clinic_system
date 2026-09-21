# Research: Foundation Hardening

**Feature**: `001-foundation-hardening` | **Date**: 2026-09-20
**Input**: `spec.md` (27 FRs, 10 SCs), `.specify/memory/constitution.md`, current code under `server/` and `client/`

Each entry resolves one unknown from the Technical Context or records a best-practice decision for a
technology the feature introduces. Format: Decision / Rationale / Alternatives considered.

---

## R1 — Baseline migration for a database created with `prisma db push`

**Decision**: Create `server/prisma/migrations/0_init/migration.sql` with
`npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script`, commit it
with `migration_lock.toml`, and adopt existing databases with
`npx prisma migrate resolve --applied 0_init` (wrapped as `npm run prisma:baseline`). Fresh
environments run `npx prisma migrate deploy` (or `migrate dev` locally). Remove the `prisma:push` script.

**Rationale**: This is Prisma's documented "baseline an existing database" procedure (Prisma 5). The
generated SQL is exactly the current structure (FR-005); `migrate resolve --applied` records the
baseline without touching tables or data (FR-003, edge case "pre-existing databases"). `migrate deploy`
refuses to run if the database has drift relative to the migration history, satisfying the "drifted
databases" edge case.

**Alternatives considered**: `prisma migrate dev` directly on the existing DB — it would detect drift
and offer to *reset* (destroying data); rejected. Hand-written SQL baseline — error-prone and would not
match the schema byte-for-byte; rejected.

## R2 — Typed value sets for the seven existing-module columns

**Decision**: Add Prisma `enum`s and switch the seven columns to them in a **second** migration
generated with `prisma migrate dev --create-only --name typed_enums`, then hand-edit the SQL so each
column conversion (a) runs a guard that raises with the offending rows if any value is outside the
allowed set, and (b) converts in place with `ALTER COLUMN … TYPE <enum> USING (<col>::text::<enum>)`,
preserving defaults.

| Prisma enum | Column(s) | Values (spec section) |
|---|---|---|
| `OrganizationStatus` | `Organization.status` | `active`, `suspended` (§5) |
| `BranchStatus` | `Branch.status` | `active`, `inactive` (§5) |
| `UserStatus` | `User.status` | `active`, `inactive`, `suspended` (§6) |
| `PatientStatus` | `Patient.status` | `active`, `inactive`, `deceased` (§7) |
| `Gender` | `Patient.gender` | `male`, `female`, `other` (§7) |
| `BloodType` | `Patient.blood_type` | `A_POS @map("A+")`, `A_NEG @map("A-")`, `B_POS`, `B_NEG`, `AB_POS`, `AB_NEG`, `O_POS`, `O_NEG` (§7) |
| `ReferralSource` | `Patient.referral_source` | `walk_in`, `social_media`, `referral`, `insurance`, `advertising`, `other` (§7) |

API contract keeps the spec's literal strings (`"A+"`, `"walk_in"`); Prisma `@map` handles the
`+`/`-` characters that are not valid enum identifiers. TypeScript code refers to the generated
`$Enums.*` types; module `.constants.ts` files re-export the allowed value arrays for validators.

**Rationale**: Constitution VI forbids free-text enums; clarification Q1 scoped this to the six existing
modules. Prisma's auto-generated SQL for text→enum does not include a data guard, hence the hand edit
(Prisma explicitly supports editing `--create-only` migrations). `Room`, `Service`, `Appointment`
columns are untouched (features 005/006/012).

**Alternatives considered**: Application-level string validation only — leaves the DB permissive and
violates VI; rejected. Converting all 14 columns — rejected by Q1.

## R3 — Repository layer shape

**Decision**: One `<module>.repository.ts` per module exporting plain async functions (matching the
existing function-style services), the only files outside `src/config/db.ts`, `prisma/`, `scripts/`
and `tests/` allowed to import Prisma. Services import their repository; controllers import services.
A Jest **architecture test** (`tests/architecture/layering.test.ts`) scans `src/**` and fails if
`config/db` or `@prisma/client` is imported anywhere except repositories/config, and if any
`res.json(`/`res.send(` appears outside `utils/response.ts`.

**Rationale**: Constitution VI, FR-012/013. A scanning test is cheaper and more reliable than a lint
plugin and runs in the same `npm test` command (FR-022).

**Alternatives considered**: Class-based repositories with DI — heavier than the codebase style;
rejected. ESLint `no-restricted-imports` — server has no ESLint; oxlint's restricted-imports support
is weaker than a 30-line test; rejected.

## R4 — Validation errors through the envelope, localised

**Decision**: Move `validateRequest` to `src/middleware/validate.middleware.ts`; it maps
`express-validator` results to `errorResponse(res, 400, 'errors.validation_error', fields)` where
`fields` is `[{ field, message }]`. Validators pass a **message object** instead of English text:
`.withMessage({ key: 'validation.required', field: 'first_name' })`; the middleware resolves
`req.t(key, { field: req.t('fields.' + field) })`. Generic rule keys (`validation.required`,
`validation.invalid_email`, `validation.invalid_uuid`, `validation.invalid_date`,
`validation.min_length`, `validation.invalid_value`) plus one `fields.<name>` label per field, in both
`en` and `ar`. Inline handlers in `auth.validator.ts` are removed in favour of the shared middleware.

**Rationale**: FR-006/007/020, constitution III & V. Generic rule keys keep the catalogue small
(≈6 rules + ≈25 field labels) instead of one key per field-rule pair.

**Alternatives considered**: Zod schemas — contradicts the constitution's standing choice
(express-validator); rejected. English messages translated client-side — violates III; rejected.

## R5 — Error handling contract

**Decision**: Add `src/shared/errors.ts` with `AppError(status, messageKey, details?)` and helpers
(`notFound(key)`, `unauthorized()`, `forbidden()`, `conflict(key)`). Services throw `AppError` instead
of `new Error('English text')`. `errorHandler` maps: `AppError` → its status/key; Prisma
`P2002` → 409 `errors.conflict`; `P2025` → 404 `errors.not_found`; body-parser `entity.parse.failed`
→ 400 `errors.invalid_json`; anything else → 500 `errors.internal_server_error`. `error` carries the
stack only when `NODE_ENV === 'development'`. A `notFoundHandler` for unknown routes returns the
404 envelope. `/health` returns `successResponse(res, { status: 'ok', timestamp })`.

**Rationale**: FR-006/008/009; the current handler translates `err.message` as a key, which leaks
English messages and stack traces for non-development environments if `NODE_ENV` is unset.

**Alternatives considered**: `http-errors` package — adds a dependency for 20 lines; rejected.

## R6 — Interim rule for `POST /api/v1/organizations`

**Decision**: `router.post('/', authenticate, denyAll)` where `denyAll` (in `src/shared/guards.ts`)
returns `errorResponse(res, 403, 'errors.forbidden')`. `requirePermission` stays a stub (002) but
responds through the envelope. All other organization routes keep `authenticate`.

**Rationale**: Clarification Q2 (nobody via API until RBAC). Keeping the route registered preserves the
contract shape and lets 002 replace `denyAll` with `requirePermission('organizations','create')`.

## R7 — Secrets and environment validation

**Decision**: Add `src/config/env.ts` that reads and validates required variables at startup
(`DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN` default `15m`, `REDIS_HOST/PORT`, `PORT` default
`5000`, `NODE_ENV`) and **exits with a clear message** if `JWT_SECRET` is missing — removing the
hard-coded fallback in `auth.middleware.ts` and `auth.service.ts`. Commit `server/.env.example`
(Appendix B keys, no values) and `server/.env.test` (localhost test values, non-secret).

**Rationale**: Constitution VII "no fallback secrets in code"; the spec's compliance goal. Small and
prevents a silent insecure deployment.

## R8 — Server test harness

**Decision**: Jest 29 + `ts-jest` + `supertest`, tests under `server/tests/` compiled with
`tsconfig.test.json` (extends base, `rootDir: "."`, includes `src` and `tests`). `jest.config.ts`:
`testEnvironment: node`, `setupFiles` loads `.env.test` via `dotenv`, `globalSetup` runs
`prisma migrate deploy` against the test database then truncates all tables; a per-file helper
`resetDb()` truncates between suites; `--runInBand` for deterministic DB state. A guard refuses to run
unless `DATABASE_URL` contains `_test` (FR-024). Redis is not required by tests (`app.ts` does not
touch Redis; only `server.ts` pings it).

Test database: `clinic_system_test` on the docker-compose PostgreSQL. `migrate deploy` is run via
`execSync`; if the database does not exist the global setup creates it first through a short
connection to the `postgres` maintenance database (`CREATE DATABASE` via `$executeRawUnsafe`) so a
clean checkout needs no manual step.

Minimum suites (FR-022/025): `auth` (login success/invalid/inactive; envelope on 401),
`organization` (GET/PUT with auth; POST → 403; anonymous → 401), `branch`, `user`, `role` (CRUD +
validation envelope), `patient` (create/search/get/update/soft-delete + validation + `ar` message),
`architecture` (layering, no raw `res.json`), `locales` (en/ar parity), `env` (missing `JWT_SECRET`
exits).

**Rationale**: Constitution IX names Jest + Supertest. ts-jest keeps one TypeScript toolchain; the
`_test` guard and truncation satisfy isolation edge cases.

**Alternatives considered**: Vitest on the server — would diverge from the constitution's named tool;
rejected. Testcontainers — heavier than the docker-compose DB already required for dev; rejected.

## R9 — Client test harness

**Decision**: Vitest + `@testing-library/react` + `@testing-library/user-event` +
`@testing-library/jest-dom` + `jsdom`. `vitest.config.ts` shares the Vite config, `environment:
'jsdom'`, `setupFiles: ['src/test/setup.ts']` which initialises a real i18next instance with the
`en`/`ar` JSON catalogues imported statically (so tests can assert Arabic text) and extends `expect`
with jest-dom. API calls are mocked with `vi.mock('../api/client')`.

Minimum suites (FR-023/025): `ui/Input`, `ui/Select`, `ui/Button` (render, required marker, error
slot, Arabic label), `pages/Login` (submit → login called; error banner in `ar`),
`pages/AddPatient` (field errors mapped inline + banner), `locales.test.ts` (en/ar key parity,
FR-019/021), `design-system.test.ts` (scan `src/pages`, `src/layout`, `src/components/*.tsx` excluding
`components/ui/` for raw `<input|select|textarea|button` — FR-017/SC-006).

**Rationale**: Constitution IX names Vitest + RTL; Vitest reuses the Vite pipeline (Tailwind 4, TS 6).

## R10 — Shared API client and configuration

**Decision**: `client/src/api/client.ts` exports an axios instance with
`baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api/v1'`, a request interceptor
adding `Accept-Language` (from i18next) and `Authorization` (from a token getter set by
`AuthContext`), and a response interceptor that unwraps the envelope and rejects with a typed
`ApiError { status, message, fieldErrors: Record<string,string> }`. Endpoint helpers live in
`client/src/api/{auth,patients,users,organizations}.ts`. Pages stop importing `axios` directly;
`axios.defaults.*` usage in `App.tsx`/`AuthContext.tsx` is removed. Commit `client/.env.example`
with `VITE_API_URL`.

**Rationale**: FR-015/016, SC-007. A single instance makes the language/credential headers and the
envelope handling testable in isolation.

**Alternatives considered**: Vite dev proxy with relative `/api/v1` — still needs a configurable
production URL; kept as an optional convenience, not the mechanism.

## R11 — Select primitive and field-error display

**Decision**: `client/src/components/ui/Select.tsx`: forwardRef native `<select>` styled identically
to `Input`, props `label`, `error`, `required`, `placeholder`, `options: { value: string; label:
string }[]`; localised required message via the same `setCustomValidity(t('common.required_field'))`
pattern. Pages render server field errors by passing `error={fieldErrors[name]}` to `Input`/`Select`
and show `message` in a summary banner (`components/ui/Alert.tsx`, a small presentational primitive
also used by `ErrorBoundary`). `ErrorBoundary` is rewritten as a function-wrapper around the class so
it can use `useTranslation`, and uses `Button`.

**Rationale**: Clarification Q3 (inline + banner); constitution IV; FR-017/017a/018. A native
`<select>` keeps RTL, keyboard and accessibility behaviour for free.

**Alternatives considered**: Headless UI / Radix select — new dependency for one control; rejected
for now (may be revisited by 006 for richer pickers).

## R12 — Locale parity and hardcoded-text guards

**Decision**: Parity is enforced by tests in both workspaces (R8/R9) comparing the recursive key
sets of `en` and `ar`. The four unused `en` groups (`appointments`, `users`, `roles`, `settings`) are
translated into `ar` and kept (spec Assumption). `MainLayout`'s "Clinic System" brand string moves to
`common.app_name`; `ErrorBoundary` strings to `errors.something_went_wrong`, `errors.unexpected`,
`common.refresh_page`.

## R13 — Dependency hygiene and scripts

**Decision** (`server/package.json`): move `express`, `cors`, `dotenv`, `bcryptjs`, `jsonwebtoken` to
`dependencies`; drop unused `ts-node-dev`; add devDeps `jest`, `ts-jest`, `@types/jest`, `supertest`,
`@types/supertest`, `oxlint`. Scripts: `dev`, `build`, `start`, `lint` (`oxlint src`), `test`
(`jest --runInBand`), `test:watch`, `prisma:generate`, `prisma:migrate` (`prisma migrate dev`),
`prisma:deploy`, `prisma:baseline` (`prisma migrate resolve --applied 0_init`), `seed`
(`tsx scripts/seed.ts`); **remove** `prisma:push`. Add `"prisma": { "seed": "tsx scripts/seed.ts" }`.
(`client/package.json`): add `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`,
`@testing-library/jest-dom`, `@vitest/coverage-v8`; scripts `test` (`vitest run`), `test:watch`.

**Rationale**: FR-014, FR-022/023, SC-008. `npm ci --omit=dev && npm start` must work.

## R14 — Seed script idempotency

**Decision**: Rewrite `scripts/seed.ts` to `upsert` (organization by name, branch by
`organization_id + code`, role by `organization_id + slug`, admin user by email) so it can run on
every fresh install and in test setup without duplicate-key failures. Password from `SEED_ADMIN_PASSWORD`
env with the current default for local dev.

**Rationale**: Spec assumption "first-run bootstrapping uses the seeding step"; with
`POST /organizations` disabled the seed is the only bootstrap path and must be safe to rerun.

## R15 — Deferred (recorded, not in scope)

- **Table names**: Prisma models have no `@@map`, so tables are PascalCase singular (`"Patient"`)
  while spec Appendix A mandates `snake_case` plural. Renaming is a structural change outside FR-005;
  defer to a dedicated small migration (candidate: alongside 002, which adds the first new tables) and
  add to the constitution's Known drift list.
- **§19 indexes** on `patients`/`appointments`: not present today; adding them is outside the
  "exact baseline" rule. Defer to 007 (patients) and 006 (appointments).
- **`patient_number` via row count**: race-prone; defer to 007 (spec assumption).
- **Rooms/WorkingHours/Holiday/Service/Appointment enums**: 005/006/012 (Q1).

## R16 — Addendum (found during implementation)

- **`prisma` CLI is a runtime dependency**: with `npm ci --omit=dev` the client is never generated
  and the server crashes on boot. Production must run `prisma migrate deploy` anyway, so `prisma`
  moved to `dependencies` and `postinstall: prisma generate` was added (SC-008 verified: 106 runtime
  packages, boots in ~2 s).
- **i18next fs backend is async**: the first requests after boot returned raw keys → `initAsync: false`.
- **Middleware order**: `express.json()` must run after the i18n middleware or parse errors are untranslated.
- **`tsc` does not emit JSON**: the build copies `src/config/locales` into `dist/` (`scripts/copy-locales.cjs`).
- **Express 5 router introspection**: mounted routers no longer expose their path; the auth-matrix test
  recovers prefixes from `app.ts` and confirms them with `layer.match()`.
- **`prisma migrate dev` is interactive-only**; the `typed_enums` migration was generated with
  `migrate diff --from-schema-datasource … --script`, hand-edited, and applied with `migrate deploy`.
- **`initImmediate` was renamed `initAsync`** in i18next 24+.
