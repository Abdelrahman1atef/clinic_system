# Implementation Plan: Foundation Hardening

**Branch**: `001-foundation-hardening` | **Date**: 2026-09-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-foundation-hardening/spec.md` (27 FRs, 10 SCs, 3 clarifications)

**Note**: This template is filled in by the `/speckit-plan` command; its definition describes the execution workflow.

## Summary

Bring the six existing server modules and the seven existing client screens into compliance with the
constitution before any new module is built: record the current schema as a baseline Prisma migration
and convert seven free-text status columns to typed enums (second migration with data guards);
introduce the repository layer, validators on every write, an `AppError`/envelope-only error path and
a disabled `POST /organizations`; add the Jest+Supertest and Vitest+RTL harnesses with architecture,
locale-parity and design-system guard tests; replace hard-coded API URLs with one configured axios
client; add `Select`/`Alert` primitives and inline field-error display; reach `en`/`ar` parity; and fix
dependency placement so a runtime-only install starts. Technical approach and every decision are in
[research.md](./research.md) (R1–R15).

## Technical Context

**Language/Version**: TypeScript 5.9 (server, `commonjs`, Node 20+), TypeScript 6.0 (client, ESM)

**Primary Dependencies**: Express 5, Prisma 5 (`@prisma/client`), `express-validator` 7, `i18next` 26 +
`i18next-http-middleware`, `jsonwebtoken`, `bcryptjs`, `ioredis` (server); React 19, React Router 7,
Vite 8, Tailwind 4, `axios`, `react-i18next` (client). **New (dev)**: `jest`, `ts-jest`, `supertest`,
`oxlint` (server); `vitest`, `jsdom`, `@testing-library/{react,user-event,jest-dom}` (client).

**Storage**: PostgreSQL 15 via Prisma; migrations in `server/prisma/migrations/` (new). Redis 7 unused
by this feature (connection kept).

**Testing**: Jest + Supertest against `clinic_system_test` (R8); Vitest + RTL with jsdom (R9).

**Target Platform**: Linux/Windows server (Node), evergreen browsers (SPA). Local infra: docker-compose.

**Project Type**: Web application (backend + frontend monorepo)

**Performance Goals**: No new runtime targets. Full local test run < 3 min (SC-004).

**Constraints**: No new business entities or endpoints (FR-005); success `data` shapes unchanged
(SC-009); existing dev databases adopted without data loss (FR-003); `express-validator` remains the
validation library (constitution); `Room`/`Service`/`Appointment` untouched (Q1).

**Scale/Scope**: 6 server modules (~900 LOC), 7 client pages (~900 LOC), 10 Prisma models,
2 locale files × 2 workspaces, ~15 new test suites.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Gate | Pre-design | Post-design | Evidence / justification |
|---|---|---|---|---|
| I | Spec §§ cited; entities/endpoints/transitions match the MVP spec | ✅ | ✅ | spec header cites §2, §3, §19, App. A/B; enum values copied from §5–§7 (data-model §3); no endpoint changes (contracts/endpoints.md) |
| II | `phases.md` items identified | ✅ | ✅ | spec "Covers phases.md"; quickstart §9 ticks them at close-out |
| III | All new strings keyed in `en` **and** `ar`; API messages via `req.t()` | ✅ | ✅ | R4 rule/field keys, R12 client keys; parity tests in both workspaces |
| IV | No raw form/button tags; new primitives in `components/ui/` | ✅ | ✅ | `Select`, `Alert` (contracts/ui-controls.md); `design-system.test.ts` guard |
| V | All responses through `utils/response.ts` | ✅ | ✅ | R5/R6; architecture test forbids `res.json` elsewhere |
| VI | Routes → controller → service → repository; validator on every write; Prisma migration committed; enums typed | ⚠ pre-existing violations | ✅ | R1–R3; this feature retires the violations for the six modules; layering test enforces going forward |
| VII | JWT + RBAC per §20 on every new route; audit entries for writes | ⚠ | ⚠ **justified** | JWT enforced everywhere + `denyAll` on org create (R6/R7). RBAC matrix and persisted audit are **not** implementable here — they are features 002 and 003 by spec/backlog design; no new route is added, so no new gap is opened. See Complexity Tracking. |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ⚠ | ⚠ **justified** | Baseline must be exact (FR-005): PascalCase table names and missing §19 indexes are pre-existing drift, deferred (R15). No table is introduced by this feature, so the "indexes in the migration that introduces the table" rule is not triggered. |
| IX | Tests for acceptance criteria, state transitions and §21 edge cases | ✅ | ✅ | R8/R9 suites map to SC-001…SC-010; no state machines in scope |
| — | New runtime dependencies justified in Complexity Tracking | ✅ | ✅ | No new **runtime** deps; dev-only test/lint tooling listed below |

**Gate result**: PASS with two justified, pre-existing deviations (VII RBAC/audit, VIII table names/indexes), each owned by a named backlog feature.

## Project Structure

### Documentation (this feature)

```text
specs/001-foundation-hardening/
├── plan.md              # This file
├── research.md          # R1–R15 decisions
├── data-model.md        # migrations, enums, validation rules, error shapes
├── quickstart.md        # end-to-end validation guide
├── contracts/
│   ├── api-envelope.md
│   ├── endpoints.md
│   └── ui-controls.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks output (not created here)
```

### Source Code (repository root)

```text
server/
├── .env.example                       # NEW — Appendix B keys
├── .env.test                          # NEW — clinic_system_test, non-secret
├── jest.config.ts                     # NEW
├── tsconfig.test.json                 # NEW — extends tsconfig, includes tests/
├── package.json                       # deps moved; scripts: test, lint, prisma:migrate/deploy/baseline, seed; prisma.seed
├── prisma/
│   ├── schema.prisma                  # + 7 enums, 7 column type changes
│   └── migrations/                    # NEW — migration_lock.toml, 0_init/, <ts>_typed_enums/
├── scripts/seed.ts                    # idempotent upserts
├── src/
│   ├── app.ts                         # + notFoundHandler; /health via envelope
│   ├── server.ts                      # validates env before start
│   ├── config/
│   │   ├── env.ts                     # NEW — required-variable validation
│   │   └── locales/{en,ar}/translation.json   # + validation.*, fields.*, errors.*
│   ├── middleware/
│   │   ├── auth.middleware.ts         # envelope; no fallback secret
│   │   ├── role.middleware.ts         # envelope (stub kept for 002)
│   │   ├── validate.middleware.ts     # NEW — validateRequest with localised field errors
│   │   └── error.middleware.ts        # AppError/Prisma mapping; dev-only stack
│   ├── shared/
│   │   ├── errors.ts                  # NEW — AppError + helpers
│   │   ├── guards.ts                  # NEW — denyAll
│   │   └── validation.ts              # NEW — reusable express-validator chains (uuidParam, pagination, enumIn)
│   ├── utils/response.ts              # unchanged API; typed
│   └── modules/
│       ├── auth/          auth.{routes,controller,service,repository,validator}.ts
│       ├── organization/  organization.{routes,controller,service,repository,validator,constants}.ts
│       ├── branch/        branch.{routes,controller,service,repository,validator,constants}.ts
│       ├── user/          user.{routes,controller,service,repository,validator,constants}.ts
│       ├── role/          role.{routes,controller,service,repository,validator}.ts
│       └── patient/       patient.{routes,controller,service,repository,validator,constants}.ts
└── tests/                             # NEW
    ├── setup/{env.ts,global-setup.ts,db.ts,auth.ts,isolation.test.ts}
    ├── architecture/{layering,envelope,migrations,auth-matrix}.test.ts
    ├── middleware/error.test.ts
    ├── locales/parity.test.ts
    ├── config/env.test.ts
    └── modules/{auth,organization,branch,user,role,patient,enums}.test.ts

client/
├── .env.example                       # NEW — VITE_API_URL
├── vitest.config.ts                   # NEW
├── package.json                       # + vitest/RTL/jsdom; scripts test, test:watch
├── public/locales/{en,ar}/translation.json   # ar parity; new common/errors keys
└── src/
    ├── api/                           # NEW — client.ts (instance, interceptors, ApiError), auth.ts, patients.ts, users.ts, organizations.ts
    ├── App.tsx                        # interceptors removed
    ├── context/AuthContext.tsx        # token getter registered with api/client
    ├── components/
    │   ├── ErrorBoundary.tsx          # localised; Alert + Button
    │   └── ui/{Input,Button,Select,Alert}.tsx
    ├── hooks/useFieldErrors.ts        # NEW — maps ApiError.fieldErrors to controls + banner
    ├── layout/MainLayout.tsx          # Button for toggles; common.app_name
    ├── pages/{Login,AddPatient,AdminUsers,AdminOrg,PatientsList,PatientProfile,Dashboard}.tsx
    │                                  # api/* helpers; Input/Select/Alert; fieldErrors mapping
    └── test/                          # NEW
        ├── setup.ts                   # i18n with static catalogues; jest-dom
        ├── mocks/api.ts
        ├── ui/{Input,Select,Button}.test.tsx
        ├── components/ErrorBoundary.test.tsx
        ├── pages/{Login,AddPatient,PatientsList,PatientProfile}.test.tsx
        ├── api/client.test.ts
        ├── locales.test.ts
        ├── architecture.test.ts
        └── design-system.test.ts
```

**Structure Decision**: Web application (Option 2) realised as the existing `server/` + `client/`
monorepo. Tests live in `server/tests/` and `client/src/test/` (Vitest convention alongside source).
No new top-level directories.

## Phase 0 — Research (complete)

All Technical Context items resolved; no `NEEDS CLARIFICATION` remained after `/speckit-clarify`.
Output: [research.md](./research.md).

## Phase 1 — Design & Contracts (complete)

- [data-model.md](./data-model.md): migration history, seven enums with conversion contract,
  validation rules per write endpoint, error and `ApiError` shapes, catalogue additions.
- [contracts/api-envelope.md](./contracts/api-envelope.md), [contracts/endpoints.md](./contracts/endpoints.md),
  [contracts/ui-controls.md](./contracts/ui-controls.md).
- [quickstart.md](./quickstart.md): nine validation blocks mapped to SC-001…SC-010.

## Implementation order (input for `/speckit-tasks`)

1. **Schema & migrations** (R1, R2): baseline → enums → constants; adopt local DB; seed idempotent (R14).
2. **Server foundations** (R5–R7): `env.ts`, `errors.ts`, `guards.ts`, `validation.ts`,
   `validate.middleware.ts`, envelope in auth/role/error middleware, 404 handler, health.
3. **Module refactor ×6** (R3, R4): repository → service → controller → validator → routes; `denyAll`
   on org create; locale keys as each module lands.
4. **Server harness** (R8, R13): Jest config, DB setup/reset, suites per module + architecture +
   locales + env; package.json deps/scripts; `oxlint`.
5. **Client foundations** (R10, R11): `api/client.ts` + helpers, `Select`, `Alert`, `ErrorBoundary`,
   `AuthContext` token getter, `App.tsx` cleanup.
6. **Client pages** (R11, R12): replace axios/raw tags, wire `fieldErrors`, translation keys,
   `ar` parity.
7. **Client harness** (R9): Vitest config, ui/page/locale/design-system tests.
8. **Close-out**: quickstart §1–§8 walkthrough, `phases.md` ticks, constitution Known-drift PATCH.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| VII — RBAC matrix not enforced (`requirePermission` remains a stub; org create hard-denied) | Permission/UserRole/RolePermission tables and roles-in-JWT are feature 002's whole scope; the spec for 001 excludes them (Assumptions). `denyAll` closes the only open write. | Implementing a partial matrix now would be redone in 002 and would need the tables 001 is forbidden to add (FR-005). |
| VII — audit entries not persisted | Feature 003 (AuditLog table, Bull queue, Winston). No new writes are added by 001. | A console-only "audit" is what exists; persisting without the table/queue design would be throwaway. |
| VIII — tables are PascalCase singular, §19 indexes absent | FR-005 requires an **exact** baseline; renaming tables/adding indexes are structural changes outside scope. Deferred to 002 (rename alongside first new tables) and 006/007 (indexes) — recorded in research R15. | Renaming in the baseline would break the "adopt existing DB without change" guarantee (FR-003). |
| New dev dependencies: `jest`, `ts-jest`, `@types/jest`, `supertest`, `@types/supertest`, `oxlint` (server); `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom` (client) | Constitution IX names these tools; FR-022/023 require a harness. All dev-only; runtime footprint unchanged. | No harness = constitution IX violation on every later feature. |
