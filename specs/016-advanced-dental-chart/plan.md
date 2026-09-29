# Implementation Plan: Advanced Dental Chart

**Branch**: `016-advanced-dental-chart` | **Date**: 2026-09-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/016-advanced-dental-chart/spec.md`, clarified 2026-09-29 (one-click
pick, surface pre-fill, the picker uses the user's style, artwork accepted with attribution).

## Summary

A second, per-user chart style. **Advanced** draws each tooth as a buccal side view with roots plus a five-surface
top view, on one 16-column grid where deciduous teeth sit with their successors. It draws the same data as the
unchanged **Basic** arch, plus root-level detail: canal, post, implant fixture, apex lesion, neck band and retained
root. A *Pick on chart* panel replaces typing tooth numbers in the procedure, planned-procedure and document dialogs.

**Server**: one allow-list entry, the preference `chart_style`, and its test. There is no endpoint, schema, RBAC or
audit change.

**Client**:
- A renderer-neutral chart contract (`chartView.ts`), a style switch (`ToothChart`) and a lazily loaded
  `anatomical/` renderer.
- Artwork generated once from the MIT-licensed upstream templates by a script that is not shipped.
- `work.ts` flags `canal` / `post` / `implant`.
- The picker panel, its dialog wrapper and its button, wired into three dialogs.
- Licence notices.

The MVP spec was amended to **v1.9** before this plan (commit `405c901`, constitution I). Decisions R1–R16 are in
[research.md](./research.md).

## Technical Context

- **Language / versions**: client TypeScript 6, React 19, Vite 8, Tailwind 4 tokens, Vitest 3 + RTL (jsdom 26).
  Server TypeScript 5.9, Express 5, Jest (preference test only).
- **Dependencies**: none added. The extraction script uses the existing devDependency `jsdom` and Node's `fetch`
  (R1).
- **Storage**: none. The preference lives in the existing `users.preferences` JSON (MVP §6 rule 9).
- **Generated source**: `client/src/components/dental/anatomical/toothSideShapes.ts`, from 9 templates, within a
  160 KB raw budget, loaded in a lazy chunk (R1, R13).
- **Testing**: client suites per R16; one server case. Existing Basic suites must pass unchanged (SC-005).
- **API surface**: `PATCH /users/me/preferences` accepts `chart_style`. There are no new routes.
- **Targets**:
  - SC-001: Basic/Advanced parity on the reference chart.
  - SC-004: a pick takes 2 steps.
  - SC-006: the chart appears in ≤ 1 s and a selection responds in ≤ 100 ms (52 teeth).
  - SC-008: 0 chart requests without read access.
- **Constraints**:
  - The chart itself is always `dir="ltr"` (MVP §10 *Chart Styles*).
  - The kit `Modal` does not stack, so the picker is a panel in place (R12).
  - A low-memory machine runs one server Jest run at a time.

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design. The result is unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities, endpoints and rules match the MVP spec | ✅ | The spec cites §10, §6 rule 9 and §21. MVP **v1.9** (commit `405c901`) adds the `chart_style` key, the §10 *Chart Styles* subsection with the drawing table, rules 11–12 (display-only styles, *Pick on chart*), the §21 *Dental Chart* table and the §24 Phase 3 row, **before** this plan. |
| II | `phases.md` items identified | ✅ | Phase 3 "Dental chart — Advanced style … and *Pick on chart*" (added by the roadmap commit `9a9afd8`); tooth entry in "Procedure management", "Treatment phases & planned procedures" and "Document upload". |
| III | New strings keyed in `en` **and** `ar` | ✅ | About 25 client keys (`dental.chart_style.*`, `dental.legend.*` Advanced items, `dental.picker.*`) in both locales, checked by `locales.test` parity. The one server message is unchanged, because the generic preference validator already localises its error. |
| IV | No raw form or button tags; new primitives in `components/ui/` | ✅ | The style toggle is the kit `SegmentedControl`, and the picker composes `Button`, `Badge`, `SegmentedControl` and `Select`. Teeth are `<g role="button">`, as in Basic (010 R12). No new kit primitive. |
| V | All responses through `utils/response.ts` | ✅ | No new controller. The preference route is unchanged. |
| VI | Layering, validators, migrations, typed enums | ✅ | No schema change. The preference is validated by the existing allow-list validator, which gains one key. The generated artwork file is data, not logic. |
| VII | JWT + RBAC per §20; audit for writes | ✅ | No new route. The preference write is audited like the others (014). The picker reads the chart only with `dental_chart:read` and otherwise makes no request (MVP §21 *Dental Chart* 1–2). |
| VIII | UUIDs, timestamps, soft delete, scoping, §19 indexes | ✅ | Not applicable; no data is added. |
| IX | Tests for acceptance criteria and §21 edge cases | ✅ | R16: a Basic/Advanced contract suite over both renderers, Advanced-only drawing tests, a layout test, an artwork integrity test, picker tests including no-request cases, dialog wiring tests and the preference allow-list test. |
| — | New runtime dependencies justified | ✅ | None. No dev dependency is added either (R1). |

## Project Structure

### Documentation (this feature)

```text
specs/016-advanced-dental-chart/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/ui.md                 # chart contract, drawing hooks, picker, toolbar
├── contracts/preferences.md        # the chart_style key on /users/me/preferences
├── checklists/requirements.md
└── tasks.md                        # /speckit-tasks
```

### Source code (touched)

```text
server/
  src/modules/user/user.constants.ts                 # PREFERENCE_VALUES.chart_style
  tests/users/preferences.test.ts                    # accept / refuse / login payload
client/
  scripts/extract-side-teeth.mjs                     # NEW one-off generator (not shipped, R1)
  public/licenses/THIRD_PARTY_NOTICES.txt            # NEW (R14)
  public/locales/{en,ar}/translation.json            # dental.chart_style.*, dental.legend.*, dental.picker.*
  src/preferences/store.ts                           # chart_style key/default; WorkView from chartView.ts
  src/components/dental/
    chartView.ts                                     # NEW ChartViewProps, ChartSelectExtra, WorkView, ChartStyle
    chartText.ts                                     # NEW tooltip / aria builders (from Odontogram)
    useToothActivation.ts                            # NEW click/keyboard → onSelect(tooth, additive, extra)
    ChartLegend.tsx                                  # NEW (Legend moved out of Odontogram, style items)
    ToothChart.tsx                                   # NEW style switch, React.lazy AnatomicalChart
    Odontogram.tsx                                   # uses the extracted pieces — behaviour unchanged
    work.ts                                          # canal / post / implant flags
    teeth.ts                                         # blankTeeth(dentition)
    DentalChartSection.tsx                           # ToothChart, style toggle, surface hint, useCallback
    ConditionDialog.tsx                              # initialSurfaces prop
    anatomical/
      toothSideShapes.ts                             # NEW generated artwork + CEJ + template map
      layout.ts                                      # NEW columnOf, layoutChart, transforms
      zones.ts                                       # NEW top-view cross + side-view zones
      SideTooth.tsx                                  # NEW one memoised tooth column
      AnatomicalChart.tsx                            # NEW the Advanced renderer (default export, lazy)
    picker/
      ToothPickerPanel.tsx                           # NEW in-place picker
      ToothPickerDialog.tsx                          # NEW Modal wrapper (used by 017)
      PickOnChartButton.tsx                          # NEW
  src/components/encounters/ProcedureDialog.tsx      # Pick on chart (one tooth)
  src/components/treatment-plans/PlannedProcedureDialog.tsx   # Pick on chart (one tooth)
  src/components/documents/TeethPicker.tsx           # Pick on chart (several teeth) — upload + edit dialogs
  src/test/components/dental/…                       # R16
```

**Structure decision**: the existing web-app layout.
- Everything new is dental UI, so it lives under `components/dental/`. The renderer is in an `anatomical/`
  subfolder, so the lazy chunk is one import, and the picker is in `picker/`.
- The kit is unchanged.
- The server change is one line plus its test.

## Implementation order (for `/speckit-tasks`)

1. **Foundation**:
   - The extraction script, the generated `toothSideShapes.ts`, the integrity test and the licence notices.
   - The preference on the server and client.
   - The locale keys.
2. **Refactor with no behaviour change**: `chartView`, `chartText`, `useToothActivation`, `ChartLegend` and the
   `WorkView` move. The Basic suite must stay green.
3. **US1 (P1), see the mouth**:
   - the `work.ts` flags, `layout`, `zones`, `SideTooth` and `AnatomicalChart` drawing rules;
   - `ToothChart` and the toolbar toggle;
   - the contract suite and the Advanced tests.
4. **US2 (P1), parity**: `onSelect` extras, the surface hint → `ConditionDialog.initialSurfaces`, the
   `useCallback`s, and the section tests.
5. **US4 (P2), children and mixed**: deciduous bands and crop, milk art and fallback, and Universal A–T labels.
   Part of this can be built alongside US1 once the layout exists.
6. **US3 (P2), picker**: `blankTeeth`, `ToothPickerPanel`/`Dialog`/`Button`, and wiring into the three dialogs.
7. **Polish**:
   - full suites, lint and build;
   - bundle check (Basic-only pages don't load the chunk);
   - the quickstart walk (EN, AR);
   - docs (phases.md, status report, CLAUDE.md structure);
   - merge (owner-triggered `/speckit-implement` run).

## Complexity Tracking

There are no constitution violations to justify.
