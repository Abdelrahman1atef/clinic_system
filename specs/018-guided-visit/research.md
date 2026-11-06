# Research: Guided Visit (018)

Decisions for [plan.md](./plan.md). The spec is [spec.md](./spec.md), clarified 2026-09-29: the chart is always open,
there is *Mark chart reviewed*, and the follow-up lives in *Summary*. MVP spec **v1.11** adds §9 rule 16 and the
*Encounter Flow* note.

## R1 — `StepBar`, a kit primitive (FR-016, constitution IV)

- **Decision**: a new `client/src/components/ui/StepBar.tsx`.
  - **Props**: `{ label: string; steps: { id: string; label: string; done: boolean }[]; current: string | null;
    onSelect(id) }`.
  - **Markup**: `<nav aria-label={label}><ol className="flex gap-ds-1 overflow-x-auto">`. Each step is a kit
    `Button` (ghost, small) with `aria-current="step"` when current.
  - **Done steps**: a `CheckCircle2` icon (`text-success`) plus a visually hidden `t('stepbar.completed')`. The
    numbers 1–6 are shown when not done.
  - **Direction**: logical spacing only, so the bar mirrors in Arabic. The bar scrolls sideways inside itself on
    narrow screens.
  - **Kit extras**: a Gallery entry (en/ar) and `test/ui/StepBar.test.tsx`.
- **Alternative rejected**: reusing `ProfileSectionBar`. It is a patient component with a fixed aria label and no
  done state. `ProfileSectionBar` stays as it is.

## R2 — Sticky placement and the scroll spy

> **Amended 2026-11-06 (DOC-02):** R2 and R3 were superseded by the 2026-10-19 revision of MVP §9 rule 16 (one section at a time, `VisitPanelBar`, `client/src/pages/Encounter.tsx:1106`); the scroll spy is no longer wired to the page.

- **Decision**:
  - `StepBar` renders **inside** the existing sticky wrapper on `Encounter.tsx:276`, under `PageHeader`. There is
    one sticky block, so nothing stacks.
  - A `ResizeObserver` on the wrapper writes its height into the CSS variable `--visit-header-h` on the page root.
    Step sections use `scroll-mt-[var(--visit-header-h)]`, an arbitrary size that is allowed.
  - A new hook, `client/src/hooks/useScrollSpy.ts (ids, topOffset)`, uses an IntersectionObserver
    (`rootMargin: -${offset}px 0px -60% 0px`, the same rule as `ProfileSectionBar`) and returns the current id. It
    does nothing when `IntersectionObserver` is undefined (jsdom).
  - **Click**: `scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })`, then
    `heading.focus({ preventScroll: true })`. Section headings get `tabIndex={-1}`.
- **Rationale**: this reuses the 014 profile pattern and keeps the header plus bar as one visual block (FR-002 to
  FR-004).

## R3 — Page layout in step order

- **Decision**: `pages/Encounter.tsx` keeps its `md:grid-cols-3` grid.
  - **Side column**: the patient card and the Actions card (cancel, reopen).
  - **Main column** (`md:col-span-2`), one `<section id="step-…" aria-labelledby>` per step, in order:
    1. `step-complaint`: the chief complaint and notes card (unchanged).
    2. `step-findings`: 017's `EncounterFindingsCard`.
    3. `step-chart`: `DentalChartSection` inline, then `EncounterDocumentsCard`, then *Mark chart reviewed*.
    4. `step-procedures`: the Procedures card (unchanged).
    5. `step-plan`: `EncounterPlansCard`, plus *New treatment plan*, which moves here from the Actions card.
    6. `step-summary`: `VisitSummaryCard` (R6), including the follow-up card, which moves here from the side column
       (clarified).
  - **Width check**: at 1280 px the main column is about 645 px, which holds the Advanced chart's 640 px minimum
    (016 R5). Narrower screens scroll inside the chart.
  - **Removed**: the chart `Modal` (l.584–604) and the `dentalChartOpen` state. The header *Dental chart* button
    becomes a scroll-to-`step-chart` shortcut.

## R4 — The chart inline, refreshed in place

- **Decision**: `DentalChartSection` gains two optional props, and nothing else changes:
  - `refreshKey?: number` — when it changes, the section calls its existing `refreshTeeth()`, which keeps the
    selection (013 B010-2).
  - `onTeethChange?: (teeth: Tooth[]) => void` — called after every load or refresh, so the page can compute the
    *Chart* tick and the summary's "conditions added in this visit".
  - `onPlanChange?: () => void` — called after `PlanTeethDialog` saves. The page bumps `plansVersion`, so the *Plan*
    card and tick update.
  - `PlanTeethDialog` gains an optional `encounterId`, passed from `DentalChartSection`'s `encounterId`. A plan it
    **creates** from a visit then carries `encounter_id`, as `PlanFormDialog` already does from the visit. This meets
    the spec edge case "Plan created from the chart: the *Plan* step ticks".
- **The visit page**:
  - It passes `allowPlan={isOpen && can('treatment_plans','write')}`.
  - Its `onTreat` no longer closes anything.
  - It passes `encounterId` only while the visit is open (as today).
  - `chartVersion` is bumped by:
    - `ProcedureDialog.onSaved`, including cancel-procedure;
    - `EncounterPlansCard` *Record*, through the same `onSaved`;
    - 017's *Add to chart* callback;
    - `PlanTeethDialog` / `PlanFormDialog` saves, through `plansVersion`, which the chart does not need, since plans
      only feed the planned layer. The planned layer reloads through the same `refreshKey`.
- **Rationale**: this is FR-008 to FR-010. Previously the Modal unmounted the chart and reloaded it on each open;
  inline, it has to be told when to refresh.
- **Modal stacking**: `ConditionDialog`, `PlanTeethDialog`, `ChartSettingsDialog` and `ProcedureDialog` each open
  alone, because no chart `Modal` is open any more. This is safer than today, where `ConditionDialog` opened inside
  the chart `Modal`.

## R5 — Completion marks, a pure function (FR-005)

- **Decision**: `client/src/components/encounters/visitSteps.ts`:

  ```ts
  visitSteps({ encounter, findings, teeth, plans, reviewed, canSee }) → { id, done }[]
  ```

  | Step | Done when |
  |---|---|
  | complaint | `encounter.chief_complaint` or `encounter.clinical_notes` is non-empty (saved values only, not drafts) |
  | findings | `findings.length > 0` (017) |
  | chart | any `teeth[].conditions` with `encounter_id === encounter.id`, **or** any non-cancelled procedure with `tooth_number`, **or** `reviewed` (session state) |
  | procedures | any non-cancelled procedure |
  | plan | any `plans[]` with `encounter_id === encounter.id`, **or** any non-cancelled procedure with `planned_procedure_id` |
  | summary | `encounter.status === 'completed'` |

  - Steps the user cannot see are dropped: chart needs `dental_chart:read`, plan needs `treatment_plans:read`.
  - `reviewed` lives in page state, is reset per visit and is not stored (clarified).
- **Server addition**: plan summaries gain `encounter_id`. This is the only server edit. `serializeSummary` in
  `treatment-plan.service.ts` adds the existing column. It is read-only and needs no migration.
  - This is a response field, not a new stored field, so FR-015 still holds. The spec wording is adjusted in this
    plan commit.

## R6 — `VisitSummaryCard` (FR-012 to FR-014)

- **Decision**: a new `client/src/components/encounters/VisitSummaryCard.tsx`, fed by the page's state, so it makes
  no requests of its own apart from the follow-up booking check.
- **Sections**, each with a *Go to step* link:
  - the complaint and notes;
  - findings grouped by kind;
  - conditions added this visit (from `teeth`);
  - procedures, with their teeth and the total (`visitTotal`);
  - plans (created here or advanced here);
  - documents (from `EncounterDocumentsCard`, which gains an `onLoaded?(docs)` callback);
  - the **follow-up card**, extracted unchanged from `Encounter.tsx` into
    `components/encounters/FollowUpCard.tsx`: its save, *Book follow-up*, chips and dirty guard all stay wired to
    the page's `followUp` state.
- **Warnings**: a `warning` `Alert` list, shown only on an open visit:
  - `no_complaint` (the saved values are empty);
  - `no_diagnosis` (no finding of kind diagnosis);
  - `no_procedure`;
  - `unsaved_notes` (`notesDirty`), which says the notes will be saved on completion;
  - `follow_up_no_date` (needed but no date);
  - `follow_up_not_booked` (needed and dated, but the patient has no scheduled or confirmed appointment on or
    after today). The check calls `patientsApi.appointments(patientId, { take: 20 })`, which already exists, once
    per summary render and again after *Book follow-up* returns.
- ***Complete visit***: a second trigger of the same `setConfirmAction('complete')` flow, for `isOpen &&
  isProvider`. The header button stays.
- **Completed or cancelled visits**: a read-only recap with no warnings.

## R7 — The assistant view (017) and permissions

- **Decision**: the steps use the same `can()` gates as their sections.
- **Assistants** (`record_findings` without `encounters:update`) see:
  - Complaint, read-only;
  - Findings, writable for symptoms and signs;
  - Chart, read-only (no `onTreat`, no `allowPlan`; `dental_chart:write` is false for them);
  - Procedures, read-only;
  - Plan, when they may read plans;
  - Summary, read-only, with no *Complete* and no follow-up save.
- **Rationale**: this is FR-015. There is no permission change.

## R8 — Tests (constitution IX)

**Client, kit and pure logic**
- `test/ui/StepBar.test.tsx`: roles, `aria-current="step"`, the hidden completed text, click calls `onSelect`,
  RTL. Plus a Gallery entry.
- `test/hooks/useScrollSpy.test.ts`: a mocked `IntersectionObserver` gives the top-most intersecting id; there is
  no crash without it.
- `test/components/encounters/visitSteps.test.ts`: every rule in R5, including:
  - drafts don't count;
  - cancelled procedures don't count;
  - a condition from another visit doesn't count;
  - `reviewed` counts;
  - hidden steps are removed.
- `test/components/encounters/VisitSummaryCard.test.tsx`: every section; each warning appears and disappears; no
  warnings when the visit is completed; *Complete* only for providers on open visits; the follow-up card saves and
  books.

**`test/pages/Encounter.test.tsx`**
- **Rewritten**: the three chart-modal tests (l.278, 288, 323). The chart is now inline, with no dialog.
  - *Treat* opens the procedure dialog directly.
  - Saving refreshes the chart (a mocked `listTeeth` is called again), and the selection is kept.
- **New**:
  - the step bar is inside the sticky wrapper, and a click calls `scrollIntoView` on the section;
  - ticks update after saving the complaint and adding a procedure;
  - *Mark chart reviewed* ticks *Chart*;
  - *Plan this tooth* is available in the visit;
  - the assistant sees read-only steps;
  - the follow-up card is inside *Summary*, and its existing tests are kept, with only their location queries
    updated.
- **Unchanged**: the existing unsaved-notes, complete, cancel and reopen tests pass.

**Server**
- `tests/treatment-plans/plans.test.ts`: a plan summary includes `encounter_id`.
