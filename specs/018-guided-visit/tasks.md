---
description: "Task list for 018 guided visit"
---

# Tasks: Guided Visit

**Input**: the design documents in `specs/018-guided-visit/`: plan.md, spec.md (clarified 2026-09-29), research.md
(R1–R8), data-model.md, contracts/ui.md and quickstart.md. MVP spec v1.11 is commit `24cb149`. This feature depends
on 016 (chart styles) and 017 (`EncounterFindingsCard`, assistant view) — the branch chain.

**Tests**: required (constitution IX). Write each story's tests first and see them fail. The Encounter page tests
that assume the chart `Modal` are rewritten in the task that removes it. All other existing Encounter tests must
pass unchanged, apart from location queries for the moved follow-up card.

**Organization**: by the spec's user stories. FR or research IDs are in brackets.

**Constraints**:
- **Text and styling**:
  - All UI text goes through `t()`, in both `client/public/locales/{en,ar}/translation.json`.
  - Use only kit components and token classes.
- **Behaviour to preserve**: §9 rule 10 (unsaved notes kept, saved on *Complete* and before *Book follow-up*, leave
  prompt) must keep working.
- **No imports from `dental-chart/`**.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline:
  - `cd client && npm test`: green on this branch, with 017 in place (merged `master` into the branch first — it was cut before 017 merged).
  - The step counts of the audit's typical visit (S009) and of *Treat* on tooth 14 (S010-3) are taken from the audit
    (`docs/audits/2026-09-27-step-audit.md`); the recount is the owner's manual walk (T020).

---

## Phase 2: Foundational

**Purpose**: the kit step bar, the scroll spy, the pure step rules, the plan `encounter_id` and the locale keys.

- [X] T002 [P] Kit `client/src/components/ui/StepBar.tsx`, exported from `ui/index.ts` [R1, contracts/ui.md §1]:
  - Tests in `client/src/test/ui/StepBar.test.tsx`:
    - `nav` with its label;
    - `ol` / `li`;
    - `aria-current="step"` only on the current step;
    - done steps have the icon and the hidden `stepbar.completed` text;
    - not-done steps show their number;
    - a click calls `onSelect(id)`;
    - it renders mirrored under `dir="rtl"`.
  - Gallery entry in `client/src/pages/dev/Gallery.tsx` (en/ar). `gallery.test`, `design-system.test` and
    `tokens.test` stay green.
- [X] T003 [P] `client/src/hooks/useScrollSpy.ts` + `client/src/test/hooks/useScrollSpy.test.ts` [R2] (amended 2026-11-06, DOC-02: built, but no longer used by the visit page since the 2026-10-19 one-section-at-a-time revision - only its test imports it):
  - With a mocked `IntersectionObserver`, it returns the top-most intersecting id.
  - It builds `rootMargin` from the offset.
  - Without `IntersectionObserver`, it returns the first id.
  - On unmount it disconnects.
- [X] T004 [P] `client/src/components/encounters/visitSteps.ts` + `client/src/test/components/encounters/visitSteps.test.ts` [R5, FR-005, data-model]:
  - One case per rule in research R5.
  - Saved values only; drafts are ignored.
  - Cancelled procedures don't count.
  - A condition from another visit doesn't count.
  - `reviewed` counts for the chart step.
  - A plan with this `encounter_id` counts, as does a procedure with `planned_procedure_id`.
  - `chart` and `plan` are dropped when `canSee` is false.
  - `summary` is done only when the visit is completed.
- [X] T005 [P] Plan summaries gain `encounter_id` [R5]:
  - `server/src/modules/treatment-plan/treatment-plan.service.ts` `serializeSummary` adds `encounter_id:
    plan.encounter_id`, so the list include must select it.
  - `client/src/api/treatment-plans.ts`: `PlanSummary.encounter_id: string | null`.
  - Test: `server/tests/treatment-plans/plans.test.ts` — a plan created with `encounter_id` shows it in
    `GET /patients/:id/treatment-plans` and `GET /treatment-plans`.
- [X] T006 [P] Locale keys (contracts/ui.md §8) in both `client/public/locales/{en,ar}/translation.json`.
  `locales.test` stays green.

**Checkpoint**: the kit, the hook and the rules are tested, and the plan list carries `encounter_id`.

---

## Phase 3: User Story 1 — See the visit as steps and jump between them (Priority: P1) 🎯 MVP

**Goal**: a sticky step bar with ticks, one-click navigation and a current-step highlight, and no blocking.

**Independent Test**: spec US1. Complaint, finding and procedure tick; *Procedures* scrolls into place; the bar
stays in view.

### Tests for User Story 1 (write first)

- [X] T007 [P] [US1] `client/src/test/pages/Encounter.test.tsx` [FR-001–FR-006]:
  - **Bar**:
    - the bar is inside the sticky wrapper (`closest('.sticky')`);
    - it has six steps for a doctor with chart and plan access;
    - without `treatment_plans:read` there is no *Plan* step;
    - without `dental_chart:read` there is no *Chart* step.
  - **Ticks**:
    - a saved complaint ticks *Complaint*; typed text alone does not;
    - adding a diagnosis ticks *Findings*, and removing it clears the tick;
    - adding a procedure ticks *Procedures*.
  - **Navigation**: clicking *Plan* calls `scrollIntoView` on `#step-plan` (mocked) and focuses its heading.
  - **No blocking**: *Complete visit* works with unticked steps; the call order of the existing notes-save test is
    kept.

### Implementation for User Story 1

- [X] T008 [US1] `client/src/pages/Encounter.tsx` [R2, R3, contracts/ui.md §3] (amended 2026-11-06, DOC-02: the sticky StepBar and scroll anchors were replaced by `VisitPanelBar` with one section shown at a time, MVP §9 rule 16 revised 2026-10-19; `Encounter.tsx:888,1106`):
  - **Sections**: wrap the existing cards in `<section id="step-…" aria-labelledby className="scroll-mt-[var(--visit-header-h)]">`,
    in step order (complaint, findings, chart placeholder, procedures, plan).
  - **Header**: render `StepBar` inside the sticky wrapper. Measure the wrapper with `ResizeObserver`, which sets
    `--visit-header-h` on the page root.
  - **Current step**: `useScrollSpy` gives the highlighted step.
  - **Ticks**: `visitSteps(…)` supplies the done marks. For now `teeth = []`; US2 wires it.
  - **Navigation**: `goToStep`.
  - **Plan step**: *New treatment plan* moves from the Actions card into the *Plan* section.
  - T007 passes.

**Checkpoint**: quickstart steps 1–2 pass.

---

## Phase 4: User Story 2 — The chart inside the visit (Priority: P1)

**Goal**: the chart is inline and always open. *Treat* and *Plan* work in place, the chart refreshes in place after
saves that change it, and *Mark chart reviewed* is available.

**Independent Test**: spec US2. *Treat* the caries on 36 from the inline chart; after saving, 36 shows the filling
with the selection kept.

### Tests for User Story 2 (write first)

- [X] T009 [P] [US2] `client/src/test/components/dental/DentalChartSection.test.tsx` [R4]:
  - changing `refreshKey` calls `listTeeth` again and keeps the selected tooth;
  - `onTeethChange` receives the teeth after load and after refresh;
  - `onPlanChange` fires after `PlanTeethDialog` saves;
  - with `encounterId`, a plan newly created by `PlanTeethDialog` is sent with `encounter_id` (in
    `client/src/test/components/treatment-plans/PlanTeethDialog.test.tsx`);
  - the profile usage (no new props) is unchanged.
- [X] T010 [P] [US2] `client/src/test/pages/Encounter.test.tsx` [FR-007–FR-011, SC-001, SC-004]:
  - **Rewrite the three chart-modal tests** (l.278, 288, 323):
    - the chart renders inline in `#step-chart`, with no dialog;
    - *Treat* on 14 opens *Add procedure* pre-filled directly;
    - there is no *Treat* without `dental_chart:write`.
  - **Refresh**: after the procedure saves, `listTeeth` is called again, 14 is still selected, and *Chart* and
    *Procedures* tick.
  - **Planning**: *Plan this tooth* is offered with `treatment_plans:write` on an open visit. A new plan created
    there reloads the plans and ticks *Plan*.
  - ***Mark chart reviewed***: it ticks *Chart*, and *Undo* clears it.
  - **Read-only**: a completed visit has a read-only chart (no *Treat*, no *Mark chart reviewed*).
  - **Header shortcut**: the header *Dental chart* button scrolls to `#step-chart`.

### Implementation for User Story 2

- [X] T011 [US2] `client/src/components/dental/DentalChartSection.tsx` [R4, contracts/ui.md §4]:
  - Add the optional `refreshKey`, handled by an effect that calls `refreshTeeth()` on change, skipping the first
    render.
  - Add `onTeethChange`, called after `load` and `refreshTeeth`.
  - Add `onPlanChange`, called after `PlanTeethDialog.onSaved`.
  - `client/src/components/treatment-plans/PlanTeethDialog.tsx` gains an optional `encounterId`, sent on `create`,
    and `DentalChartSection` passes its `encounterId` to it.
  - T009 passes.
- [X] T012 [US2] `client/src/pages/Encounter.tsx` [R3, R4]:
  - **Chart section**:
    - Remove the chart `Modal` and the `dentalChartOpen` state.
    - Render `DentalChartSection` inline in `#step-chart`, with `allowPlan`, `onTreat` (without closing),
      `refreshKey={chartVersion}`, `onTeethChange={setTeeth}` and `onPlanChange={() => setPlansVersion((v) => v + 1)}`.
    - Render `EncounterDocumentsCard` below it.
  - **Refresh**: bump `chartVersion` in `ProcedureDialog.onSaved` (including cancel) and in 017's *Add to chart*
    callback.
  - ***Mark chart reviewed***: session state, reset when the visit id changes.
  - **Header**: the *Dental chart* button calls `goToStep('chart')`.
  - T010 passes.

**Checkpoint**: quickstart steps 3–5 pass. US1 and US2 together are the MVP.

---

## Phase 5: User Story 3 — Visit summary before completing (Priority: P2)

**Goal**: a summary step that recaps the visit, carries the follow-up, shows soft warnings and offers *Complete*.

**Independent Test**: spec US3. A visit with a complaint and a procedure but no diagnosis shows the recap and "No
diagnosis recorded", and completing still works.

### Tests for User Story 3 (write first)

- [X] T013 [P] [US3] `client/src/test/components/encounters/VisitSummaryCard.test.tsx` [FR-012–FR-014]:
  - **Recap**:
    - rows for the complaint, findings by kind, conditions added (only those with this `encounter_id`),
      procedures with the total, plans, documents and follow-up;
    - each *Go to step* calls `onGoTo`.
  - **Warnings**:
    - each warning appears for its condition and disappears when fixed;
    - `follow_up_not_booked` uses `upcomingAppointments`;
    - there are no warnings on a completed visit.
  - ***Complete***: shown only with `canComplete`, and it calls `onComplete`.
- [X] T014 [P] [US3] `client/src/test/pages/Encounter.test.tsx` [FR-012–FR-014]:
  - **Follow-up**: the follow-up card is inside `#step-summary`; the existing follow-up tests (save toast, date
    chips, *Book follow-up* saves first) pass with updated location queries.
  - ***Complete* from the summary**: it opens the same confirm and saves pending notes first (the call order is
    asserted, like the existing test).
  - **Assistant** (017 user): the summary is read-only, with no *Complete* and no follow-up save.

### Implementation for User Story 3

- [X] T015 [US3] `client/src/components/encounters/FollowUpCard.tsx`: extract l.365–401 of `Encounter.tsx` unchanged
  in behaviour, with props per contracts/ui.md §6.
- [X] T016 [US3] `client/src/components/documents/EncounterDocumentsCard.tsx`: add the optional `onLoaded(docs)`,
  called after each list load. Its own tests stay green.
- [X] T017 [US3] `client/src/components/encounters/VisitSummaryCard.tsx` with the `summaryWarnings` helper [R6,
  contracts/ui.md §7]:
  - **Data**: the upcoming-appointment check through `patientsApi.appointments(patientId, { take: 20 })`, re-run
    after *Book follow-up* returns.
  - **Page wiring** (`pages/Encounter.tsx`): `#step-summary` holds the `VisitSummaryCard` with `followUpCard={<FollowUpCard …/>}`,
    `canComplete={isOpen && isProvider}` and `onComplete={() => setConfirmAction('complete')}`.
  - **Side column**: the follow-up card is removed from it.
  - T013 and T014 pass.

**Checkpoint**: quickstart steps 6–7 pass.

---

## Phase 6: Polish & Cross-Cutting

- [X] T018 Assistant path walk (017 × 018): the steps are read-only except *Findings*. Automated coverage is T014
  plus 017's T019. Add any missing case to `client/src/test/pages/Encounter.test.tsx`.
- [X] T019 Full suites:
  - `cd client && npm test && npm run lint && npm run build`;
  - `cd server && npx jest --runInBand --forceExit tests/treatment-plans` (plus the whole suite once).
- [ ] T020 Quickstart walk, `specs/018-guided-visit/quickstart.md` steps 1–10, in English and Arabic (owner,
  manual).
  - Include the step recount against T001's baseline (SC-001, SC-003).
  - Record the result in `docs/status-report.md`.
- [X] T021 Docs:
  - `phases.md`: tick "Guided visit".
  - `docs/status-report.md`.
  - `specs/README.md`: mark 018 implemented.
  - `CLAUDE.md` structure: `ui/StepBar`, `hooks/useScrollSpy`, `components/encounters/{visitSteps,VisitSummaryCard,FollowUpCard}`,
    and the new `DentalChartSection` props.
- [X] T022 Finish per CLAUDE.md: commit, `git merge --no-ff` into `master` (after 016 and 017 are merged), and push
  `master` and `018-guided-visit`. **Only as the last step of an owner-started `/speckit-implement`.**

---

## Dependencies & Execution Order

- **Setup (T001)** → **Foundational (T002–T006)**, which are all [P].
- **US1 (T007–T008)** needs T002–T004.
- **US2 (T009–T012)** needs US1 (the sections exist) and T011 before T012.
- **US3 (T013–T017)** needs US1. It is independent of US2, apart from `teeth` in the summary, which is empty until
  US2 (tests stub it).
- **Polish** comes after the stories.

## Parallel Example: Foundational

```text
T002 StepBar | T003 useScrollSpy | T004 visitSteps | T005 plan encounter_id | T006 locales
```

## Implementation Strategy

1. **MVP = Foundational + US1 + US2**: the steps and the inline chart. This removes the chart window, the most
   repeated extra step.
2. **US3**: the summary and the follow-up move.
3. **Polish**: the assistant walk, the recount, docs and merge.
