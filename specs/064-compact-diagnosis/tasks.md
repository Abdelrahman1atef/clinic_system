# Tasks — 064 compact diagnosis workspace

## Setup and specification

- [X] T001 Read MVP §§7/9/12/20, constitution, rules, current visit/intake/avatar/coverage code and page tests.
- [X] T002 Fetch origin, inspect every unmerged branch, and create `064-compact-diagnosis` from `origin/master`.
- [X] T003 Record owner clarification «اتفاق خصم للشركة» as existing discount coverage in `spec.md` and `research.md`.
- [X] T004 Prepare spec, plan, research, data model, UI contract and quickstart in `specs/064-compact-diagnosis/`.
- [X] T005 (2026-11-06: 063 and the audit branches are merged; rechecked) Recheck overlap with `063-clinic-einvoicing` and `bugfix/audit-f2-e2e`; wait/finish overlapping work before
  touching MVP, shared feature documentation or translations (AGENTS.md §2).
- [X] T006 (applied as v1.63.10, with the required-entries rule; phases.md / specs/README.md entries follow with the build) Apply the proposed presentation amendment to `docs/mvp-specification-v1.md`; add unchecked 064 entries to
  `phases.md` and `specs/README.md`. Re-evaluate `plan.md` Constitution Check before implementation.
- [X] T007 Cross-check spec/plan/tasks: existing coverage only, no new company field/payer, client-only scope,
  clinical-context/draft retention and permission checks consistent. MVP amendment and verification remain open gates.

## Tests first — do not build before observed red

- [X] T008 Add preliminary layout, identity-deduplication and patient-figure regression cases in
  `client/src/test/pages/Encounter.051.test.tsx`; keep existing assertions until their amendment is applied.
- [X] T009 (observed on master by the planner 2026-11-05: the 4 new cases failed, the other 15 of `Encounter.051.test.tsx` passed) When the test window opens, check for any existing Jest/Vitest/Playwright process, then run the new 064
  cases alone; record the actual first failures in `quickstart.md`. Do not treat pending cases as observed red.
- [X] T010 (done 2026-11-06) Extend page/context tests for stored photo and unreadable-photo fallback, authorized cash/discount/insurance,
  expired insurance, missing Patients Read, loading/error versus null, policy Modal and read-only behavior.
- [X] T011 (done) Add/retain intake, assistant permissions, clinical alerts/medication courses, draft-preservation and
  stale-write checks in the owning existing test suites. Observe the new relevant failures before implementing them.

## Build client

- [X] T012 (done: `useVisitContext.ts`, `VisitContextCards.tsx`) Add permitted optional photo/coverage reads and context-card presentation in `client/src/pages/Encounter.tsx`
  or focused `client/src/components/encounters/VisitContextCards.tsx`; ignore stale responses and preserve error state.
- [X] T013 (done: `PatientStrip` `contextOnly`) Consolidate strip identity/appointment/intake without removing alerts, incomplete marker, active courses
  or read-only notices; keep other `PatientStrip.tsx` call sites unchanged.
- [X] T014 (done: `InsurancePolicyModal.tsx`) Add read-only insurance-policy Modal using existing kit and coverage labels/helpers; no billing inference.
- [X] T015 (done: `compact` prop) Compact the visit intake presentation through existing `EncounterIntakeCard.tsx` / `IntakeValues.tsx`,
  retaining one loader, one editor, notes, recorder metadata, units and BMI.
- [X] T016 (done) Arrange complaint/signs/diagnosis in three desktop columns with notes below in `Encounter.tsx`; retain
  `grid-cols-1`, mobile order, note suggestions, Save notes and all existing draft/stale-write logic.
- [X] T017 (done) Update superseded 051 layout expectations to the approved presentation; keep all functional assertions.
  Reuse existing EN/AR strings; add paired keys only after translation-file conflicts are resolved.

## Polish, gate, documentation and merge

- [X] T018 (456 client tests in 37 files green; the new server file 12/12) Run focused affected suites to green; record actual red/green evidence and counts in `quickstart.md`.
- [X] T019 (typecheck 0; shards 787 / 920 / 1081 / 747 passed, 0 failed; build:check 0, 239.8 of 267 KB) Run client typecheck, lint, all four Vitest shards serially and build:check during the permitted window.
- [ ] T020 Check 390/1366 px, EN/AR, light/dark, keyboard policy Modal, long values, one-click details and no duplicates
  in a local browser only after ensuring local ports are free and API uses clinic_app. Otherwise report not checked.
- [~] T021 (help topic `record_diagnosis` en/ar, `CLAUDE.md`, `specs/README.md`, `phases.md` done; `docs/status-report.md` is the planner's record) Update relevant EN/AR user stories and Help topics, `CLAUDE.md`, `specs/README.md`, `phases.md`,
  `docs/status-report.md`, and this feature's tasks/quickstart with actual completion and gate counts.
- [ ] T022 Mark the queue entry complete only when the work is done. Obtain the required planner check for the MVP
  presentation amendment, update from origin/master, rerun checks affected by the merge, merge --no-ff and push.

## User Story 4 — the required-entries rule (server + client, added 2026-11-06)

- [X] T023 Migration `services_need_record` (boolean, default false, additive) + rollback; schema; `ORGANIZATION_UPDATABLE_FIELDS` + validator; the Owner's toggle in the clinic settings page beside *Services need a diagnosis* (EN/AR).
- [X] T024 One server function `missingForServices(encounter)` (complaint, signs_symptoms, diagnosis) used by `POST /encounters/:id/procedures` (422 `errors.procedure_record_incomplete`, all-or-nothing for per-tooth creates) and by `GET /encounters/:id` (`services_need_record`, `missing_for_services`).
- [X] T025 (server 12/12, client 3 page cases + the pure mirror + the settings toggle) Tests first (observe red): the six §21 Encounter rows 15–20, the 422 body, the visit read field, the setting's Owner-only change, off by default; then the client Services-section message and disabled *Add service*.
- [X] T026 Client: *Add service* disabled with the missing parts and a link to *Diagnosis*; keep the existing 051 reminder; EN/AR keys; help text.
- [X] T027 (server: encounters, organizations, clinical-catalog, architecture, rbac matrix, registry - 29 files green; client as T019) Gate: typecheck, lint, build, the server files above, `tests/architecture`, `rbac`, `migrations`, client shards; record counts here.
