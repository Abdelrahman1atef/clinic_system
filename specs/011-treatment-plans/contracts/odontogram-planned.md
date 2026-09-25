# UI Contract: planned work on the odontogram (FR-024 – FR-027)

Research [R12, R16, R17](../research.md). Client files: `components/dental/{Odontogram,DentalChartSection,
ToothPanel,SelectionCard,work}.tsx|ts`, `components/treatment-plans/PlanTeethDialog.tsx`,
`api/dental.ts`.

## Data

`api/dental.ts` declares `PlannedToothItem`
(`{ id, plan_id, plan_number, name, dental_kind: DentalProcedureKind | null, surfaces, status, scheduled_date }`)
and `Tooth` gains `planned?: PlannedToothItem[]`. Absent ⇒ the caller may not read plans; the client
additionally gates on `can('treatment_plans','read')`.

## View selector

- Three `Button size="sm"` in the chart card actions (region-filter pattern): *Existing*, *Planned*,
  *Both*; active = `variant="primary"` + `aria-pressed="true"`, others `secondary`.
- State `WorkView = 'existing' | 'planned' | 'both'`, default `both`, persisted under `localStorage`
  key **`dental.workView`** with try/catch read/write helpers (like `dental.labelMode`); unknown stored
  values fall back to `both`.
- Hidden (and treated as `existing`) when the caller cannot read plans.
- `Odontogram` gets `view: WorkView` (default `'existing'`) and `showPlanned: boolean` (default `false`)
  so existing callers/tests are unchanged; `DentalChartSection` passes
  `showPlanned = can('treatment_plans','read')`.

## Drawing (per tooth, `planned` items filtered to open statuses by the server)

`plannedWork = plannedWorkOf({ status: tooth.status, planned: tooth.planned ?? [] })` — a new pure helper in
`components/dental/work.ts` (research R17). It returns
`{ fill, ring, veneer, pulp, pontic, bridge, extraction, marker, kinds }`:

- **present tooth**: fill/ring/veneer/pulp/pontic/bridge by the same kind rules as `workOf`;
  `extraction = kinds includes 'extraction'`; `marker` whenever **any** item's kind has no shape
  (scaling, other, `dental_kind` null), even next to shaped items (crown + scaling → ring and marker) —
  an extraction never sets `marker` by itself.
- **missing tooth**: only `ring` for a planned implant or pontic and `pontic`/`bridge` for a planned
  pontic; everything else draws nothing (the items are still listed in the panel).

`workOf()` itself is unchanged (existing work keeps its 010 behaviour).

| Kind(s) | Planned drawing | Classes / attributes |
|---|---|---|
| filling, sealant, inlay/onlay | fill of the planned surfaces (whole crown if none) | `fill-primary-light` + dashed outline of the filled zone `stroke-primary` `strokeDasharray="4 3"`, `data-planned="fill"` |
| crown, implant, bridge abutment | ring around the crown | `stroke-primary` dashed `4 3`, `fill="none"`, `data-planned="ring"` |
| bridge pontic | pontic silhouette + ring | `fill-primary-light` + dashed ring, `data-planned="pontic"` |
| veneer | buccal arc | dashed `stroke-primary`, `data-planned="veneer"` |
| root canal, post & core | pulp mark | dashed `stroke-primary` circle, `data-planned="pulp"` |
| extraction | cross over the tooth | dashed `stroke-primary` X, `data-planned="extraction"` |
| scaling, other, none | small planned marker | `fill-surface stroke-primary` dashed circle, `data-planned="marker"` |
| neighbouring planned bridge units (same arch & dentition) | connector | dashed `stroke-primary` width 4, `data-planned-connector` (from `bridgeConnectors` over planned units) |

Rules:
- Layer order: existing work → **planned** → generic existing marker → labels; open conditions stay
  drawn beneath outlines as today and remain visible (planned fills are semi-transparent).
- Impacted/unerupted keep `stroke-text-faint` dash `6 5`; planned uses `stroke-primary` dash `4 3` —
  distinguishable by colour and rhythm (FR-025).
- Missing tooth: only planned implant (ring) and pontic are drawn; other planned items are listed only.
- `view === 'existing'` → no planned layer; `'planned'` → no existing-work layer and no existing
  connectors (conditions, statuses, labels stay); `'both'` → both.
- The SVG stays `dir="ltr"` (never mirrored).

## Legend, tooltip, panel

- Legend item `data-legend="planned"`: dashed primary swatch, label `dental.legend.planned` — rendered
  **only when `showPlanned`** (the `Legend` component takes that prop).
- Tooltip (the SVG `<title>`, plain text, no links) appends `t('dental.planned.tooltip', { kinds })`
  when the tooth has planned items and the view shows them; the linked list lives in the panel.
- `ToothPanel` adds a `DetailCard` *Planned work* (only with planned items): table plan number (link
  `/treatment-plans/:plan_id`), name, kind, surfaces, status badge, scheduled date.

## Plan procedure for selected teeth (FR-027, P2 optional)

- `DentalChartSection` takes an explicit `allowPlan` prop (default `false`): `PatientProfile` passes
  `true`; the encounter's *Dental chart* modal never does (whatever the encounter's state), because
  modals do not stack.
- `SelectionCard` gains *Plan procedure* when `allowPlan && can('treatment_plans','write')`.
- `PlanTeethDialog` fields: target plan `Select` (patient's draft plans + "New plan…" with a title
  `Input`), phase `Select` (plan's phases + "New phase…" with a name `Input`), service `Select`
  (required), discount, notes. Submit = create plan (if new) → add phase (if new) →
  `POST /treatment-phases/:id/procedures/bulk`. The dialog **keeps the ids of a plan/phase it created**:
  if the bulk call fails, the user fixes the input and retries against the same plan/phase (no
  duplicates); an unused empty draft plan is visible on the patient's plans list and can be cancelled.
  On success the chart reloads (planned items appear once the plan is presented — the dialog says so).
