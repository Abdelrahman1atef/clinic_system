# Implementation Plan: Periodontal Charting

**Branch**: `019-periodontal-charting` | **Date**: 2026-09-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/019-periodontal-charting/spec.md`, clarified 2026-09-29:
recession-positive margin, assistants may write, `+` prefix for 10–15 mm, Owner/Admin reopen. It builds on 016
(side-view artwork, `columnOf`) and 018 (the visit *Chart* step) — branch chain `016 → 017 → 018 → 019`.

## Summary

This feature adds dated periodontal exams per patient, covering the 32 permanent teeth:
- **Per site** (six per tooth): probing depth, gingival margin (recession positive), bleeding and suppuration.
- **Per tooth**: mobility and furcation per anatomical entrance.
- **Computed**: attachment level is computed from depth and margin, not stored.

The screens are:
- a keyboard-first entry grid in the standard probing order, saving one tooth at a time;
- a buccal and lingual graph drawn on 016's artwork;
- a summary;
- completion that fixes the summary and adds the exam to the timeline;
- Owner/Admin reopen;
- per-site comparison between exams.

**Server**
- One migration: 2 enums, 3 tables, 4 indexes, and a permission data step for `perio_chart` read, write and
  reopen.
- A new `perio` module with 8 routes, a timeline source and service-recorded tooth audits.
- `shared/perio.ts` holding the rules, summary and compare logic.

**Client**
- `api/perio.ts`.
- `components/perio/`: grid, graph, summary, section and metrics mirror.
- Lazily loaded `PerioExam` and `PerioCompare` pages.
- A profile section and a visit entry point.

The MVP spec was amended to **v1.12** before this plan (commit `1ec066d`, constitution I). Decisions R1–R10 are in
[research.md](./research.md).

## Technical Context

- **Language / versions**: server TypeScript 5.9, Express 5, Prisma 5, PostgreSQL 15. Client TypeScript 6, React
  19, Vite 8, Tailwind 4 tokens.
- **Dependencies**: none added.
- **Storage**: migration `<ts>_perio_charting` ([data-model.md](./data-model.md)). Each exam has 32 tooth readings
  and up to 192 site rows.
- **Transactions**: exam creation (the exam and its 32 readings), tooth save, complete and reopen, all under a
  per-exam `FOR UPDATE` lock.
- **Testing**:
  - Server: Jest + Supertest (`clinic_system_test`), one run at a time.
  - Client: Vitest + RTL. Grid key events use `code`.
  - A shared JSON fixture checks that the server and client summary and compare results match.
- **API surface**: 8 new routes ([contracts/endpoints.md](./contracts/endpoints.md)).
- **Targets**:
  - SC-001: no mouse needed, one keystroke per single-digit site.
  - SC-002: a tooth save within 1 s, with nothing lost.
  - SC-003: the summary matches a hand count.
  - SC-004: 100% of ±2 mm changes flagged.
  - SC-005: the exam page opens in under 2 s.
- **Constraints**:
  - No raw inputs or buttons, so the grid is a `role="grid"` of focusable cells.
  - The artwork chunk loads only on perio pages; the routes are lazy.
  - The grid and graph are always `dir="ltr"`.

## Constitution Check

*Evaluated before Phase 0 and again after Phase 1 design; the result did not change.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities, endpoints and rules match the MVP spec | ✅ | The spec cites §10, §18, §19, §20, §21, §17 and §7. MVP **v1.12** (commit `1ec066d`) defines the three entities, rules P1–P9, the 8 endpoints, the §18 states, the §19 indexes, the §20 rows and the §21 table **before** this plan. |
| II | `phases.md` items identified | ✅ | Phase 3 "Periodontal charting" (roadmap commit `9a9afd8`). |
| III | Strings in `en` **and** `ar`; API messages via `req.t()` | ✅ | About 70 client keys and 12 server keys ([contracts/ui.md](./contracts/ui.md) §7). Parity tests run on both sides. |
| IV | No raw form or button tags; primitives in `components/ui/` | ✅ | The grid uses `div role="grid"` / `gridcell` with roving focus; it is display and keyboard handling, not a form control. Skip toggles are kit `Chip`s, the pass selector is a kit `SegmentedControl`, and actions are kit `Button`s. |
| V | Responses through `utils/response.ts` | ✅ | The new controller uses `successResponse` / `createdResponse`. |
| VI | Layering, validators, migration, typed enums | ✅ | The `perio` module has routes, controller, service, repository, validator and constants. Every write and every param has a validator. The migration is made with `prisma migrate dev` plus the data step. There are 2 new enums. |
| VII | JWT + RBAC per §20; audit | ✅ | New resource `perio_chart` (read, write, reopen). The registry audits create, update, complete, reopen and delete; the tooth save is service-audited (5-segment path, research R4/R5). The routes are added to the §20 replay and the auth-matrix. |
| VIII | UUIDs, timestamps, soft delete, scoping, §19 indexes | ✅ | UUID PKs and timestamps. Exams are scoped by branch → organisation. Drafts that were never completed are soft-deleted; completed exams can never be deleted. The §19 indexes are in the migration that creates the tables. |
| IX | Tests | ✅ | R10 covers rules, fixture parity, lifecycle and state machine, ranges and entrances, overwrite, audit, timeline, the grid key map, graph drawing, pages and permissions. |
| — | New runtime dependencies justified | ✅ | None. |

## Project Structure

### Documentation (this feature)

```text
specs/019-periodontal-charting/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/endpoints.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks
```

### Source code (touched)

```text
server/
  prisma/schema.prisma, prisma/migrations/<ts>_perio_charting/migration.sql
  src/config/permissions.ts                                      # 3 rows
  src/shared/perio.ts                                            # NEW rules, summary, compare, probing order
  src/modules/perio/{routes,controller,service,repository,validator,constants,timeline}.ts   # NEW
  src/modules/audit/audit.registry.ts                            # perio-exams entry (+ model union)
  src/modules/dental/dental.service.ts                           # toothStatusesByNumber read helper
  src/app.ts                                                     # mounts
  src/config/locales/{en,ar}/translation.json
  tests/{perio/*, fixtures/perio-reference.json, rbac/matrix.test.ts, architecture/auth-matrix.test.ts,
         migrations/perio-grants.test.ts}
client/
  src/api/perio.ts                                               # NEW
  src/components/perio/{metrics.ts, PerioEntryGrid.tsx, PerioGraph.tsx, PerioSummary.tsx, PatientPerioSection.tsx}   # NEW
  src/pages/{PerioExam.tsx, PerioCompare.tsx}                    # NEW (lazy routes)
  src/pages/{PatientProfile.tsx, Encounter.tsx}, src/App.tsx
  public/locales/{en,ar}/translation.json
  src/test/{components/perio/*, pages/PerioExam.test.tsx, pages/PerioCompare.test.tsx, fixtures/perio-reference.json}
```

**Structure decision**: perio is its own server module and its own client component folder. It depends on the
dental layer only for read-only helpers: the chart's missing teeth at creation, and the 016 artwork and `columnOf`
for display. There is no reverse dependency.

## Implementation order (for `/speckit-tasks`)

1. **Foundation**:
   - migration, permission rows and data step;
   - `shared/perio.ts` with the fixture;
   - module skeleton with routes, validators, registry, mounts and route registration;
   - API helper, locale keys and client `metrics.ts`.
2. **US1 (P1), entry**: start (skip from chart, examiner, visit link), tooth save (ranges, entrances, overwrite,
   audit), `PerioEntryGrid` (key map, saving, reference values), the `PerioExam` page shell and the profile
   section.
3. **US2 (P1), graph and summary**: `PerioGraph` on 016 art, `PerioSummary`, and the live summary on read.
4. **US3 (P2), lifecycle and compare**: complete, reopen, delete, timeline source, the compare page, reference
   values from the previous exam, and the visit entry point.
5. **Polish**: full suites, lint and build; migration rehearsal; performance check; quickstart walk (EN/AR); docs;
   merge (owner-started `/speckit-implement`, after 016–018).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Custom `role="grid"` of focusable cells instead of kit inputs | 168+ sites need single-keystroke entry, auto-advance in probing order and marks on the last site (SC-001) | 192 kit `Input`s would need a click or Tab per site, and the typed-field model can't express "digit and advance", `+` prefixes or mark toggles without fighting native input behaviour |
