# Implementation Plan: Guided Visit

**Branch**: `018-guided-visit` | **Date**: 2026-09-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/018-guided-visit/spec.md`, clarified 2026-09-29: the chart is always
open, there is *Mark chart reviewed*, and the follow-up is in *Summary*. It builds on 016 (chart styles) and 017
(findings); the branch chain is `016 → 017 → 018`.

## Summary

The visit page becomes a guided page:
- a sticky **step bar** (Complaint, Findings, Chart, Procedures, Plan, Summary) with completion ticks that never
  block;
- the **dental chart inline**, always open and in the user's style, with *Treat* and planning working in place and
  a refresh after each save that changes it;
- a **summary** that recaps the visit, carries the follow-up and shows soft warnings.

The client is restructured into step sections. The only server edit adds the existing `encounter_id` to
plan-summary responses (research R5). The MVP spec was amended to **v1.11** before this plan (commit `24cb149`).
Decisions R1–R8 are in [research.md](./research.md).

## Technical Context

- **Language / versions**: client TypeScript 6, React 19, Vite 8, Tailwind 4 tokens. Server TypeScript 5.9 (one
  serializer line).
- **Dependencies**: none added.
- **Storage**: none. *Mark chart reviewed* is page state only.
- **Testing**: client Vitest + RTL (mocked `IntersectionObserver` / `ResizeObserver` / `scrollIntoView`); one server
  Jest case.
- **API surface**: no new routes. The plan list and summary items gain `encounter_id` (read-only).
- **Targets**:
  - SC-001: *Treat* in ≤ 5 steps.
  - SC-002: any section in 1 step.
  - SC-003: a typical visit in ≤ 21 steps.
  - SC-004: the chart refreshes in place within 1 s.
  - SC-005: 0 blocked completions.
- **Constraints**:
  - The kit `Modal` does not stack. Removing the chart `Modal` lets the chart's dialogs open alone.
  - §9 rule 10's unsaved-notes behaviour must be preserved.

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design. The result is unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; behaviour matches the MVP spec | ✅ | The spec cites §9, §18, §10, §22 and §20. MVP **v1.11** (commit `24cb149`) adds §9 rule 16 and the *Encounter Flow* note **before** this plan. The plan-summary `encounter_id` is an existing field exposed in a list response, with no entity or endpoint change. |
| II | `phases.md` items identified | ✅ | Phase 3 "Guided visit" (roadmap commit `9a9afd8`) and "Clinical encounter UI" (extension). |
| III | Strings in `en` **and** `ar` | ✅ | About 25 client keys (`encounter.steps.*`, `encounter.summary.*`, `stepbar.*`), checked by `locales.test` parity. No server strings. |
| IV | No raw form or button tags; primitives in `components/ui/` | ✅ | `StepBar` is added to the kit with a Gallery entry and tests. `VisitSummaryCard`, `FollowUpCard` and the sections compose kit components. |
| V | Responses through `utils/response.ts` | ✅ | The changed serializer returns through the existing controller. |
| VI | Layering, validators, migrations | ✅ | No schema change. The serializer change stays in the service. |
| VII | JWT + RBAC per §20; audit | ✅ | No new route or permission. Every control keeps its current `can()` gate, including 017's assistant view. |
| VIII | Data rules | ✅ | Not applicable; no data change. |
| IX | Tests | ✅ | R8 covers the StepBar, the scroll spy, the completion-mark rules, the summary warnings, the rewritten inline-chart tests, the refresh-in-place and the assistant path. |
| — | New runtime dependencies justified | ✅ | None. |

## Project Structure

### Documentation (this feature)

```text
specs/018-guided-visit/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/ui.md
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks
```

### Source code (touched)

```text
server/src/modules/treatment-plan/treatment-plan.service.ts     # serializeSummary: encounter_id
server/tests/treatment-plans/plans.test.ts
client/src/components/ui/StepBar.tsx (+ index.ts), client/src/pages/dev/Gallery.tsx
client/src/hooks/useScrollSpy.ts                                # NEW
client/src/components/encounters/{visitSteps.ts, VisitSummaryCard.tsx, FollowUpCard.tsx}   # NEW
client/src/components/dental/DentalChartSection.tsx             # refreshKey, onTeethChange
client/src/components/documents/EncounterDocumentsCard.tsx      # onLoaded
client/src/api/treatment-plans.ts                               # PlanSummary.encounter_id
client/src/pages/Encounter.tsx                                  # step sections, StepBar, inline chart, no chart modal
client/public/locales/{en,ar}/translation.json
client/src/test/{ui/StepBar.test.tsx, hooks/useScrollSpy.test.ts, components/encounters/visitSteps.test.ts,
                 components/encounters/VisitSummaryCard.test.tsx, pages/Encounter.test.tsx}
```

**Structure decision**:
- New encounter pieces live in `components/encounters/`, with the step bar in the kit.
- `DentalChartSection` gains two optional props and is otherwise unchanged, so the patient profile is unaffected.

## Implementation order (for `/speckit-tasks`)

1. **Foundation**: the `StepBar` kit and Gallery entry, `useScrollSpy`, `visitSteps`, the plan-summary
   `encounter_id`, and the locale keys.
2. **US1 (P1), steps**: step sections and ids, the StepBar in the sticky wrapper, the header-height variable, and
   the ticks wired to page state.
3. **US2 (P1), inline chart**:
   - the `DentalChartSection` props;
   - the modal removed and the chart inline;
   - `onTreat` without closing, `allowPlan`;
   - `chartVersion` bumps and *Mark chart reviewed*;
   - the rewritten modal tests.
4. **US3 (P2), summary**: `FollowUpCard` extracted and moved, `VisitSummaryCard` with its warnings and *Complete*,
   and `EncounterDocumentsCard.onLoaded`.
5. **Polish**:
   - the assistant-view walk;
   - full suites, lint and build;
   - the step recount against the audit's S009 (quickstart);
   - the EN/AR walk;
   - docs;
   - merge (owner-started `/speckit-implement`, after 016 and 017 are merged).

## Complexity Tracking

There are no constitution violations to justify.
