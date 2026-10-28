# Tasks: Doctor's Visit Flow (clinic feedback 2026-10-27, G3)

**Input**: spec.md, plan.md, mvp-amendment.md. Lane 3 (owner "go" 2026-10-28). Tests first, seen failing; one test
process at a time (AGENTS.md §3). `[P]` = different files. Paths from the repository root.

**Written 2026-10-28 by an agent without a test runner** (low memory; another worktree's gate was running): every gate
task below reads "not run (agent had no test runner)" — the owner's next step (`quickstart.md`, status-report GATE051).

## Phase 1: Setup
- [X] T001 Branch `051-doctor-visit-flow` (the worktree was prepared on 050 with master's 045); the §9 rule numbers 26–27
      were still free in v1.48 (§9 ended at rule 25) and §21 *Encounter* had rows 1–4 — no renumbering needed
- [X] T002 `spec.md`, `plan.md`, `tasks.md` in `specs/051-doctor-visit-flow/`; `quickstart.md` (gate log, walk)
- [X] T003 MVP spec v1.49 in `docs/mvp-specification-v1.md` (Document Version, §5 row + endpoint note, §8 rules 18/22 note/27,
      §9 Procedure `diagnosis_id`, Encounter Flow, rules 8/10/16/21, new rules 26/27, endpoint notes, §19 index, §20 note,
      §21 Encounter 5–11, §22 steps 9/11/14/16 and the module row); `phases.md` item (open)

## Phase 2: Server tests first (red)
- [X] T004 [P] `server/tests/encounters/procedure-diagnosis.test.ts`: this visit's / an earlier visit's diagnosis → 201 with
      `diagnosis_id` and `diagnosis`; another patient / a symptom / a removed finding / a cancelled visit / another
      organisation's id → 400 `errors.diagnosis_link_invalid`; own-scope doctor → another doctor's 400, Admin 201
- [X] T005 [P] same file: setting on → create without link 400, off → 201; update changes the link 200, clears it 400 (on)
      / 200 (off); an older unlinked row's notes edit and status-only cancel 200 (on)
- [X] T006 [P] same file: `DELETE /diagnoses/:id` linked to a live service → 409 naming it; after cancelling → 200 (the
      link kept); `GET /encounters/:id` `services_need_diagnosis`, `earlier_diagnoses` (own scope = own visits, Admin all,
      assistant `[]`, completed visit `[]`); audit diff has `diagnosis_id`
- [X] T007 [P] `server/tests/encounters/procedure-quantity.test.ts` (tooth + 2 → 400; toothless 2 → 201; partial denture with
      covered teeth 2 → 201; raise to 2 → 400; tooth set on a 2 → 400; older 2 kept on a notes / unchanged edit)
- [X] T008 [P] `server/tests/modules/organization-diagnosis-setting.test.ts` (default off, Owner 200 + audit diff, Admin 403,
      non-boolean 400)
- [X] T009 `server/tests/encounters/procedures.test.ts` (quantity 2 moves to a toothless row) and
      `server/tests/billing/invoice-from-visit.test.ts` (the crown is an older quantity-2 row set through Prisma; billing
      assertions unchanged); red run — not run (agent had no test runner)

## Phase 3: Server build
- [X] T010 Migration `server/prisma/migrations/20261029120000_doctor_visit_flow/migration.sql` (hand-written, additive);
      `server/prisma/schema.prisma` Procedure `diagnosis_id` + relation, Diagnosis `procedures`, Organization
      `services_need_diagnosis`; `prisma generate` — not run (agent had no test runner)
- [X] T011 `encounter.constants.ts` (`diagnosis_id`, `LINKABLE_DIAGNOSIS_KINDS`, `MAX_EARLIER_DIAGNOSES`) and
      `encounter.validator.ts` (`uuidBody('diagnosis_id', true)`)
- [X] T012 `encounter.repository.ts`: settings select, `findLinkableDiagnosis`, `findEarlierDiagnoses`,
      `findLiveProceduresLinkedTo`, procedure `diagnosis` in `DETAIL_INCLUDE` and `PROCEDURE_INCLUDE`
- [X] T013 `encounter.service.ts`: `assertDiagnosisLink`, required-when-on, quantity per tooth in `addProcedure` /
      `updateProcedure`; `removeDiagnosis` guard; `getEncounterDetail` fields
- [X] T014 [P] `organization.constants.ts`, `organization.validator.ts`
- [X] T015 [P] `server/src/config/locales/{en,ar}/translation.json` (four keys, `fields.diagnosis_id`,
      `fields.services_need_diagnosis`, `errors.encounter_empty` "closing the visit")
- [X] T016 [P] `server/src/cli/demo-clinic.ts`, `server/src/cli/demo/showcase.ts` link services;
      `server/tests/cli/{demo-clinic,demo-showcase}.test.ts` assert the links
- [ ] T017 Server green — not run (agent had no test runner)

## Phase 4: Client tests first (red)
- [X] T018 [P] `client/src/test/components/appointments/useTodayActions.051.test.tsx`
- [X] T019 [P] `WaitingTable.test.tsx` (doctor *Open* / *Closed visits* / *All*; reception *All*), `pages/Today.test.tsx`
      (the doctor's *Done* fold)
- [X] T020 [P] `client/src/test/pages/Encounter.051.test.tsx`
- [X] T021 [P] `visitSteps.test.ts`, `VisitSummaryCard.test.tsx`, `EncounterFindingsCard.test.tsx`
- [X] T022 [P] `PatientVisitHistory.test.tsx`
- [X] T023 [P] `DiagnosisPicker.test.tsx` + `ProcedureDialog.diagnosis.test.tsx`
- [X] T024 [P] `ProcedureDialog.teeth.test.tsx`, `VisitServicesCard.test.tsx`
- [X] T025 [P] `client/src/test/pages/AdminOrg.diagnosis.test.tsx`
- [X] T026 Label tests to *Open visit* / *Close visit*, panel names in `Encounter*.test.tsx`, `test/help/content.test.ts`;
      red run — not run (agent had no test runner)

## Phase 5: Client build
- [X] T027 `client/src/api/encounters.ts`, `client/src/api/organizations.ts` types
- [X] T028 `useTodayActions.tsx` (*Open visit* modes, *Close visit* + confirm)
- [X] T029 [P] `WaitingTable.tsx`, `TodayBoard.tsx`, `todayGroups.ts` (`isDoctorBoard`)
- [X] T030 [P] `AppointmentDialog.tsx`, `PreVisitPanel.tsx`, `pages/PatientHub.tsx` labels
- [X] T031 `EncounterFindingsCard.tsx` `kinds` / `title` / `searchLabel`
- [X] T032 `visitSteps.ts`, `VisitSummaryCard.tsx`
- [X] T033 `pages/Encounter.tsx` (sections, aliases, default, strip, Services reminder, picker props, `diagnosisLinks`)
- [X] T034 `DiagnosisPicker.tsx` (new) + `ProcedureDialog.tsx` (picker, quantity)
- [X] T035 [P] `VisitServicesCard.tsx` (*Tooth*, *Linked to*, the cancel list) — the reminder sits in the page's Services section
- [X] T036 [P] `PatientVisitHistory.tsx` (*Visits*, *This visit*, upload per row)
- [X] T037 [P] `pages/AdminOrg.tsx` toggle
- [X] T038 [P] `client/public/locales/{en,ar}/translation.json`, `help.json` (`record_diagnosis`, `open_visit`,
      `complete_visit`, `record_procedures`, `upload_xray`, `record_symptoms_signs`, `record_intake`), `helpTopics.ts`
- [ ] T039 Client green, 390 px / 1366 px checks — not run (agent had no test runner)

## Phase 6: Browser journeys
- [X] T040 `e2e/critical-path.spec.ts` (*Open visit*, the Diagnosis section, the pre-picked *For diagnosis* and *Linked to*,
      *Close visit*, the panel union) and `e2e/arabic.spec.ts` («فتح الزيارة», «إغلاق الزيارة»)
- [ ] T041 e2e run and the `clinic_app` walk — not run (agent had no test runner)

## Phase 7: Polish and hand-off
- [ ] T042 Full local gate in `quickstart.md` — not run (agent had no test runner)
- [X] T043 Docs: `phases.md` item (open until merged), `specs/README.md` row, `docs/status-report.md` row + hand-off,
      `docs/todo-later.md` *051*, `CLAUDE.md` `# 051`, `docs/user-stories-and-workflows.md` + `.ar.md` (US-DOC-02, 03, 06, 10)
- [ ] T044 Independent review of the diff — for the owner's session
- [ ] T045 Report to the owner; merge `--no-ff` + push only on "merge"; tell 052 the billing slot is ready
