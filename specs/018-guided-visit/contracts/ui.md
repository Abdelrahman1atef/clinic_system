# UI Contract: Guided Visit (018)

> **Amended 2026-11-06 (DOC-02):** Superseded in part by MVP spec §9 rule 16 (*Revised 2026-10-19*): the visit page is no longer one scrolling page with a sticky `StepBar` and `#step-*` anchors. It shows one section at a time through `components/encounters/VisitPanelBar` (`?panel=` in the address, inactive sections `hidden`: `client/src/pages/Encounter.tsx:126-130,888,1106`). `StepBar` now lives in `packages/ui/src/StepBar.tsx` and is used only by the dev gallery; `useScrollSpy` only by its test. Sections 1 to 3 below describe the original 018 design.

## 1. Kit: `StepBar` (`client/src/components/ui/StepBar.tsx`, exported from `ui/index.ts`)

```ts
interface StepBarStep { id: string; label: string; done: boolean }
interface StepBarProps { label: string; steps: readonly StepBarStep[]; current: string | null; onSelect: (id: string) => void }
```

**Markup**:
- `<nav aria-label={label} data-testid="step-bar">`, containing `<ol class="flex gap-ds-1 overflow-x-auto">`.
- One `<li>` per step, each holding a kit `Button` (`variant="ghost" size="sm"`) with `aria-current={current === id ?
  'step' : undefined}` and `data-step={id}` / `data-done`.

**Content**:
- **Not done**: the step number (1…n).
- **Done**: a `CheckCircle2` icon (`text-success`, `aria-hidden`) plus
  `<span className="sr-only">{t('stepbar.completed')}</span>`.
- **Current**: `bg-primary-light text-primary-strong`.

**Styling**: tokens only, with logical spacing. The bar mirrors in RTL.

## 2. `useScrollSpy` (`client/src/hooks/useScrollSpy.ts`)

```ts
useScrollSpy(ids: readonly string[], topOffset: number): string | null   // top-most intersecting section id
```

It uses `rootMargin: -${topOffset}px 0px -60% 0px`, and returns `ids[0]` when `IntersectionObserver` is unavailable.

## 3. `pages/Encounter.tsx` structure

```text
<div style="--visit-header-h: {measured}px">
  <div className="sticky top-0 z-20 …" ref={headerRef}>          // existing wrapper
    <PageHeader … actions={Complete visit · Attach document · Dental chart (→ scroll to step-chart) · Back}/>
    <StepBar label={t('encounter.steps.label')} steps={…} current={spy} onSelect={goToStep}/>
  </div>
  alerts (read-only notice, patient alerts)                          // existing
  grid md:grid-cols-3
    side:  Patient DetailCard · Actions DetailCard (cancel, reopen)
    main:  <section id="step-complaint" className="scroll-mt-[var(--visit-header-h)]" aria-labelledby=…> Chief complaint card
           <section id="step-findings">  EncounterFindingsCard (017)
           <section id="step-chart">     DentalChartSection (inline) · EncounterDocumentsCard · [Mark chart reviewed]
           <section id="step-procedures"> Procedures card
           <section id="step-plan">      EncounterPlansCard · [New treatment plan]
           <section id="step-summary">   VisitSummaryCard (incl. FollowUpCard, Complete visit)
  dialogs: FindingDialog · ProcedureDialog · confirm/cancel/remove modals · PlanFormDialog     // chart Modal removed
</div>
```

- `goToStep(id)`: `document.getElementById('step-'+id).scrollIntoView(…)`, then focus the section heading
  (`tabIndex=-1`).
- **Step labels**: `encounter.steps.{complaint,findings,chart,procedures,plan,summary}`.

## 4. `DentalChartSection` additions

```ts
refreshKey?: number                          // change → refreshTeeth() (selection kept)
onTeethChange?: (teeth: Tooth[]) => void     // after each load/refresh
onPlanChange?: () => void                    // after PlanTeethDialog saves (page reloads plans)
```

`PlanTeethDialog` gains an optional `encounterId?: string`, passed as `encounter_id` when it creates a new plan.

These are optional; the patient profile does not pass them.

**Visit props**:
- `patientId`, `patientDateOfBirth`;
- `encounterId={isOpen ? id : undefined}`;
- `allowPlan={isOpen && can('treatment_plans','write')}`;
- `onTreat` (unchanged gate, no modal close);
- `refreshKey={chartVersion}`, `onTeethChange={setTeeth}`.

## 5. *Mark chart reviewed*

- It is a secondary `Button` under the chart. It is shown on an open visit to users who may update the visit.
- It toggles to *Chart reviewed ✓*, a success `Badge` with an *Undo* ghost button.
- Page state only.

## 6. `FollowUpCard` (`components/encounters/FollowUpCard.tsx`)

This is extracted as-is from `Encounter.tsx` l.365–401. The page keeps its state (`followUp`, `followUpDirty`,
`saveFollowUp`, `bookFollowUp`), and the card receives them as props:

```ts
{ value; onChange; disabled; onSave; onBook; saving }
```

## 7. `VisitSummaryCard` (`components/encounters/VisitSummaryCard.tsx`)

```ts
interface VisitSummaryCardProps {
  encounter: EncounterDetail; findings: Diagnosis[]; teeth: Tooth[]; plans: PlanSummary[]; documents: DocumentRow[];
  notesDirty: boolean; followUpCard: ReactNode; canComplete: boolean; onComplete: () => void; onGoTo: (step: StepId) => void;
  upcomingAppointments: Appointment[];
}
```

**Layout**: `Card title={t('encounter.summary.title')}`, containing:

1. A warnings `Alert variant="warning"` list: `encounter.summary.warning.{no_complaint,no_diagnosis,no_procedure,
   unsaved_notes,follow_up_no_date,follow_up_not_booked}`. The last one has an inline *Book follow-up*. The list is
   shown only while the visit is open.
2. A `DetailRow` list of:
   - the complaint;
   - findings by kind (017 group labels);
   - "Conditions added" (teeth in the user's notation plus the condition type);
   - procedures (name, tooth, total), with the visit total;
   - plans;
   - documents.

   Each row has a ghost *Go to step* link (`encounter.summary.go_to`). Empty rows show `encounter.summary.not_recorded`.
3. `followUpCard`.
4. `canComplete && <Button>{t('encounter.actions.complete')}</Button>`, which calls `onComplete`, the same confirm as
   the header.

**Completed or cancelled visits**: the same rows, read-only, with no warnings and no *Complete*.

## 8. i18n keys (en + ar)

- `encounter.steps.{label, complaint, findings, chart, procedures, plan, summary, mark_reviewed, reviewed, undo_reviewed}`
- `encounter.summary.{title, go_to, not_recorded, conditions_added, visit_total, warning.*}`
- `stepbar.completed`
