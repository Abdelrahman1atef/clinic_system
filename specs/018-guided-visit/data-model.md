# Data Model: Guided Visit (018)

**No database change and no stored field.** Everything below is derived on the client from data the visit page
already loads (research R5).

## Response addition (read-only)

The plan list and summary items (`GET /patients/:id/treatment-plans`, `GET /treatment-plans`) gain
`encounter_id: string | null`, the existing `treatment_plans.encounter_id` column. In the client this is
`PlanSummary.encounter_id`.

## Derived client state (`pages/Encounter.tsx`)

| State | Source | Used for |
|---|---|---|
| `encounter` | `encountersApi.get` (existing) | Complaint, findings (017), procedures, follow-up, status |
| `teeth: Tooth[]` | `DentalChartSection.onTeethChange` | *Chart* tick, summary "conditions added this visit" (`condition.encounter_id === encounter.id`) |
| `plans: PlanSummary[]` | `treatmentPlansApi.listForPatient` (existing) | *Plan* tick (`encounter_id === encounter.id`) |
| `documents` | `EncounterDocumentsCard.onLoaded` | Summary documents list |
| `chartVersion: number` | Bumped after procedure save or cancel, *Record* of a planned item, 017 *Add to chart* | `DentalChartSection.refreshKey` |
| `chartReviewed: boolean` | *Mark chart reviewed* (page session; reset when the visit id changes) | *Chart* tick |
| `upcomingAppointments` | `patientsApi.appointments(patientId, { take: 20 })`, filtered to scheduled/confirmed on or after today | Summary warning `follow_up_not_booked` |

## `visitSteps` (pure, `components/encounters/visitSteps.ts`)

```text
StepId = 'complaint' | 'findings' | 'chart' | 'procedures' | 'plan' | 'summary'
visitSteps(input: { encounter, findings, teeth, plans, reviewed, canSee: { chart: boolean; plan: boolean } })
  → { id: StepId, done: boolean }[]      // in order; 'chart' dropped unless canSee.chart, 'plan' unless canSee.plan
```

The rules are in research R5. The function reads saved values only, never unsaved drafts.

## `summaryWarnings` (pure, `components/encounters/VisitSummaryCard.tsx` helper)

```text
Warning = 'no_complaint' | 'no_diagnosis' | 'no_procedure' | 'unsaved_notes' | 'follow_up_no_date' | 'follow_up_not_booked'
summaryWarnings({ encounter, findings, notesDirty, followUp, upcomingAppointments }) → Warning[]   // [] unless in_progress
```
