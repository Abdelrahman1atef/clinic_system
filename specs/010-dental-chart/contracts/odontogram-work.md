# UI contract — existing work drawn on the odontogram (Amendment B)

Source data: `Tooth.procedures` (`{ id, kind, surfaces }[]`, non-cancelled, not removed) from
`GET /dental-charts/:id/teeth`. Pure helpers in `client/src/components/dental/work.ts`.

## Layers per tooth (crown frame — mirrored with its quadrant, never with the language)

Drawn bottom → top: crown fill/shade → **restoration fill** → condition zones (red/amber) → outline →
**ring / veneer arc / pulp mark** → missing cross (unless pontic) → generic marker.

| Kind | Layer | Shape | Token classes | `data-work` |
|---|---|---|---|---|
| filling, sealant, inlay_onlay | restoration fill | the recorded surfaces' zones clipped to the outline; the whole crown when no surfaces | `fill-accent`, opacity 0.55 | `fill` (+ `data-fill-surface` per zone, or `whole`; `data-surface` stays reserved for condition zones) |
| crown, implant, bridge_abutment | ring | the outline scaled ×1.14 about the centre | `stroke-accent`, `fill-none` | `ring` |
| veneer | arc | quadratic arc along the buccal edge | `stroke-accent`, width 3 | `veneer` |
| root_canal, post_core | pulp mark | hollow circle r 5 at the centre | `stroke-accent`, `fill-surface` | `pulp` |
| bridge_pontic | pontic + ring | outline filled, solid, full opacity, no missing cross, **plus** the crown ring above (MVP §10 "crown ring for … pontic") | `fill-accent-soft`, `stroke-accent` | `pontic` and `ring` |
| extraction, scaling, other | generic marker | today's dot — only when the tooth has no drawn kind | `fill-primary` | (`data-marker="procedure"`) |

**Missing tooth**: only the pontic (with its ring and bridge connectors) is drawn; other work stays in the history.
**Several entries**: layers combine; fill surfaces union (any whole-tooth fill → whole crown).

## Bridge connectors (arch level, drawn on top of the crowns)

Adjacent positions (same arch, same ring):
upper `1-8 … 1-1 | 2-1 … 2-8`, lower `4-8 … 4-1 | 3-1 … 3-8` (FDI quadrant-position; deciduous
`5-5 … 5-1 | 6-1 … 6-5`, `8-5 … 8-1 | 7-1 … 7-5`). A connector joins two adjacent teeth when both carry
`bridge_abutment` or `bridge_pontic`: a round-capped bar across the contact point — the middle half of the
segment between the two crown centres — `stroke-accent`, width 5, `pointer-events-none`,
`data-connector="<fdiA>-<fdiB>"`. (Neighbouring crowns touch, so a line drawn underneath would be hidden.) Never across arches, never permanent ↔ deciduous; a missing
tooth without a pontic breaks the chain.

## Tooltip and legend

- `<title>`: `Tooth <label> · <status> · <open conditions…> · <kinds…>` (kinds in enum order, translated).
- Legend adds: restoration (`bg-accent`), crown (`rounded-full border-2 border-accent`), veneer,
  root canal, pontic (`bg-accent-soft border border-accent`), bridge (`h-1 bg-accent`) — keys
  `dental.legend.{restoration,crown,veneer,pulp,pontic,bridge}`; the existing *Procedure recorded* entry stays.

## Summary (FR-038)

*Existing work* row: one `Badge` per drawn kind present on ≥ 1 tooth — `Crown · 2` — counted by
teeth with the same missing-tooth rule; `dental.summary.no_work` when none.

## Procedure dialog (FR-035)

Kind `Select` (13 options, enum order, `dental.procedure_kind.*`) beside material/shade, shown once
the tooth number is valid; pre-filled from the chosen service's `dental_kind` (else `other`); hint
`dental.procedure_fields.kind_hint_extraction` / `_implant` under it for those kinds. Submit sends
`dental.kind` whenever a tooth number is set.
