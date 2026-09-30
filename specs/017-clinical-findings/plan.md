# Implementation Plan: Clinical Findings

**Branch**: `017-clinical-findings` | **Date**: 2026-09-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/017-clinical-findings/spec.md`, clarified 2026-09-29: ICD-10-CM, a
bilingual chronic entry, a most-used list, and assistants recording symptoms and signs. It builds on 016 (branch
chain `016 → 017`) for *Pick on chart*.

## Summary

Visit diagnoses become **findings** of four kinds, picked from a per-organisation bilingual **clinical catalogue**
or typed.
- **Catalogue**: seeded with ICD-10-CM K00–K14 plus dental symptoms, signs and chronic conditions, and searchable in
  English, Arabic (letter-form insensitive), code or synonym.
- **Diagnoses** carry a role and a certainty.
- **Teeth**: any finding may carry teeth, picked on the chart. A mapped finding can be pushed onto the dental chart
  with *Add to chart*.
- **Chronic conditions** are added to the patient's chronic conditions in the same change, and audited.
- **Assistants** may record symptoms and signs on the in-progress visits of their branch.

**Server**:
- One migration: 3 enums, the `clinical_catalog_items` table, 5 new `diagnoses` columns, `type` made nullable, 5
  indexes, and a permission data step.
- The `clinical-catalog` module (5 routes, seed and search), `shared/arabic.ts`, and the `requireAnyPermission`
  middleware.
- Encounter service changes: per-kind rules, catalogue snapshot, the chronic append, and wider visibility for
  record-findings holders.
- Timeline params and 3 permission rows.

**Client**:
- A kit `Combobox`.
- `EncounterFindingsCard` and `FindingDialog` (from `DiagnosisDialog`) on the visit page, plus its assistant variant.
- *Add to chart* using the existing bulk dental calls.
- The `AdminClinicalCatalog` page and nav item.
- `api/clinical-catalog.ts`, `utils/arabic.ts`, and the timeline string.

The MVP spec was amended to **v1.10** before this plan (commit `7f0f0c2`, constitution I). This plan commit adds the
`seed_key` row to the v1.10 catalogue table (research R6). Decisions R1–R12 are in [research.md](./research.md).

## Technical Context

- **Language / versions**: server TypeScript 5.9, Express 5, Prisma 5, PostgreSQL 15 (`pg_trgm` present); client
  TypeScript 6, React 19, Vite 8, Tailwind 4 tokens.
- **Dependencies**: none added.
- **Storage**: migration `<ts>_clinical_findings` ([data-model.md](./data-model.md)). Existing diagnoses become
  kind `diagnosis` with a `NULL` certainty. Data step: 3 permission pairs plus system-role grants for existing
  organisations.
- **Seed data**: about 375 entries per organisation (about 300 ICD-10-CM K-codes plus about 75 symptoms, signs and
  chronic conditions). Idempotent and insert-only, run at organisation creation, at boot and by `npm run seed`.
- **Redis**: no new keys. The chronic append calls `invalidatePatient`.
- **Transactions**:
  - finding create plus chronic append (`SELECT … FOR UPDATE` on the patient);
  - catalogue writes (single row).
- **Testing**: server Jest + Supertest (`clinic_system_test`), one run at a time; client Vitest + RTL.
- **API surface**: 5 new routes (`/clinical-catalog`). 3 routes change guard (`any-of`) and gain fields. Encounter
  list and detail visibility widens for record-findings holders.
- **Targets**:
  - SC-001: a coded diagnosis in ≤ 4 steps.
  - SC-002: 95% top-5 hits.
  - SC-003: results in < 0.5 s for 1,000 entries.
  - SC-004: 100% of chronic findings reach the alerts.
  - SC-008: an assistant records a symptom in ≤ 4 steps.
- **Constraints**:
  - A doctor has no `patients:update`, so the chronic append happens server-side.
  - The kit `Modal` doesn't stack; the finding teeth picker opens from the page, not from inside `FindingDialog`.
  - Low-memory machine; stop the API dev server before `prisma generate` (Windows EPERM).

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design. The result is unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities, endpoints and rules match the MVP spec | ✅ | The spec cites §9, §7, §10, §19, §20, §21 and §17. MVP **v1.10** (commit `7f0f0c2`) has the `ClinicalCatalogItem` entity, the Diagnosis fields, §9 rules 11–15, the catalogue endpoints, §10 rule 13, the §19 indexes, the §20 rows plus note (d), and the §21 table, all **before** this plan. `seed_key` is added to the v1.10 table in this plan commit. |
| II | `phases.md` items identified | ✅ | Phase 3 "Clinical findings" (roadmap commit `9a9afd8`) and "Diagnosis management" (extension). |
| III | Strings in `en` **and** `ar`; API messages via `req.t()` | ✅ | About 60 client keys (`encounter.findings.*`, `catalog.*`, `combobox.*`, nav, resources, actions, timeline) and about 11 server keys ([contracts/ui.md](./contracts/ui.md) §7), with parity tests on both sides. Every seeded entry has EN and AR names. |
| IV | No raw form or button tags; new primitives in `components/ui/` | ✅ | `Combobox` is added to the kit, with a Gallery entry and tests, before any use. The card, dialog and page compose kit components only. |
| V | Responses through `utils/response.ts` | ✅ | The new controller uses `successResponse` / `createdResponse`. |
| VI | Layering, validators, migration, typed enums | ✅ | The `clinical-catalog` module has routes, controller, service, repository, validator and constants. Raw SQL for search and most-used lives in the repository. Validators exist for every write and query. The migration is created with `prisma migrate dev` plus a hand-written data step. There are three new enums. |
| VII | JWT + RBAC per §20; audit for writes | ✅ | The new routes use `clinical_catalog:read/write`. Finding routes use `requireAnyPermission` plus per-kind service checks (research R3). The catalogue audit comes from the registry entry; the chronic append is service-audited as a patient update (R4). New routes are in the §20 replay and the auth-matrix. |
| VIII | UUIDs, timestamps, soft delete, scoping, §19 indexes | ✅ | UUID PK and timestamps. Scoping is by `organization_id`. Catalogue entries are deactivated, never deleted. Findings keep the soft delete. §19 v1.10 indexes are in the creating migration. |
| IX | Tests for acceptance criteria and §21 edge cases | ✅ | R12: seed, search, most-used, CRUD, findings rules, chronic append, the assistant path, the migration data step, the Arabic fold, and client tests for every story and edge case. |
| — | New runtime dependencies justified | ✅ | None. |

## Project Structure

### Documentation (this feature)

```text
specs/017-clinical-findings/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/endpoints.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks
```

### Source code (touched)

```text
server/
  prisma/schema.prisma                                   # 3 enums, ClinicalCatalogItem, Diagnosis columns, type nullable
  prisma/migrations/<ts>_clinical_findings/migration.sql # generated + hand-written permission data step
  src/config/permissions.ts                              # 3 rows
  src/middleware/role.middleware.ts                      # requireAnyPermission
  src/shared/arabic.ts                                   # NEW foldSearchText
  src/modules/clinical-catalog/{routes,controller,service,repository,validator,constants,seed}.ts   # NEW
  src/modules/encounter/{encounter.routes,encounter.service,encounter.repository,encounter.validator,
                         encounter.constants,encounter.timeline}.ts   # kinds, snapshot, chronic, visibility
  src/modules/organization/organization.service.ts       # seed catalogue on create
  src/modules/permission/permission.service.ts           # provisionAllOrganizations also seeds catalogues
  src/modules/audit/audit.registry.ts                    # clinical-catalog entry (+ model union)
  src/app.ts                                             # mount /api/v1/clinical-catalog
  src/config/locales/{en,ar}/translation.json
  scripts/seed.ts                                        # seedOrganization
  tests/{clinical-catalog/*, encounters/findings|chronic|assistant-findings.test.ts, shared/arabic.test.ts,
         rbac/matrix.test.ts, architecture/auth-matrix.test.ts, migrations/clinical-findings-grants.test.ts}
client/
  src/components/ui/Combobox.tsx (+ index.ts), src/pages/dev/Gallery.tsx
  src/api/{encounters.ts, clinical-catalog.ts (NEW), dental.ts (initChart use)}
  src/utils/arabic.ts                                    # NEW mirror for "on this visit"
  src/components/encounters/findings/{EncounterFindingsCard,FindingRow,addToChart}.ts(x)   # NEW
  src/components/encounters/FindingDialog.tsx            # from DiagnosisDialog.tsx
  src/pages/{Encounter.tsx, AdminClinicalCatalog.tsx (NEW), PatientProfile.tsx (timeline string)}
  src/App.tsx, src/layout/navigation.ts
  public/locales/{en,ar}/translation.json
  src/test/…                                             # R12
```

**Structure decision**:
- The catalogue is its own module, because it has its own resource and routes.
- Findings stay in the encounter module, because they are the existing diagnoses (R1).
- The client splits the findings UI into `components/encounters/findings/`.
- The only kit addition is `Combobox`.

## Implementation order (for `/speckit-tasks`)

1. **Foundation**:
   - the migration (schema plus permission data step), `permissions.ts` rows, `requireAnyPermission` and
     `shared/arabic.ts`;
   - the catalogue module (search, most-used, CRUD, seed and seeding hooks);
   - the kit `Combobox`, API helpers and locale keys.
2. **US1 (P1), coded findings**: the finding rules in the encounter service and validator (kind, certainty, type,
   snapshot, immutability), `EncounterFindingsCard` with search, groups and one-click role/certainty, and
   `FindingDialog`.
3. **US2 (P1), other kinds**: the chronic append (server) with its audit and cache; the widened visibility and
   per-kind checks for assistants (server), plus the client's assistant variant.
4. **US3 (P2), teeth and chart**: `tooth_numbers`, the picker in rows, and `addToChart`.
5. **US4 (P3), catalogue upkeep**: the admin page and nav item.
6. **Polish**:
   - timeline params and string;
   - full suites, lint and build;
   - migration rehearsal on a copy with an existing organisation;
   - owner review of the Arabic names;
   - quickstart walk (EN, AR);
   - docs (phases.md, status report, CLAUDE.md structure, specs/README.md);
   - merge (owner-started `/speckit-implement`).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Hand-written permission data step in a migration (first of its kind) | Existing organisations' system roles must receive the new pairs once (FR-006); boot/seed provisioning never updates existing roles (research R2) | A boot-time "new pair" grant misses pairs created by `npm run seed` before boot; a manual admin step contradicts FR-006 |
| Widened encounter visibility tied to one action (`record_findings`) | Clarified owner decision: assistants record symptoms/signs on in-progress branch visits, but today they see no visit | Changing assistants' `encounters:read` to `all` would expose completed visits and every other write path |
