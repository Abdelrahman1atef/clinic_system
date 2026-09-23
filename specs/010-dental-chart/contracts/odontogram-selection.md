# UI contract — odontogram labels, selection, filters and summary (Amendment A)

## Label modes (FR-026)

| Mode | Permanent (stored 1–32) | Deciduous (stored 51–85) |
|---|---|---|
| universal | `1`…`32` | `A`…`T` |
| fdi | `11`…`48` | `51`…`85` |
| palmer | `8┘`…`1┘` (UR), `└1`…`└8` (UL), `┌1`…`┌8` (LL), `1┐`…`8┐` (LR) | `E┘`…`A┘`, `└A`…`└E`, `┌A`…`┌E`, `A┐`…`E┐` |

Selected with a `Select` in the chart card actions; persisted in `localStorage['dental.labelMode']`.
Applies to chart labels, tooth tooltips/aria labels, the tooth panel title and the selection card.

## Selection (FR-028)

| Input | Effect |
|---|---|
| click / Enter / Space on a tooth | selection = [that tooth]; filters cleared |
| Ctrl/Cmd + click / Enter / Space | toggle that tooth; filters cleared |
| filter chip (upper, lower, UR, UL, LL, LR, anterior, posterior) | toggle the chip; selection = non-missing teeth matching **all** active chips |
| *Clear* | selection = []; chips off |
| chart reload / successful bulk add | selection = []; chips off |

Every selected tooth renders with the selected outline and `aria-pressed="true"`.
1 selected → tooth panel; ≥ 2 → selection card (tooth labels, *Add condition to selected* for
`dental_chart:write`, *Clear selection*).

## Summary (FR-027)

Rows: present · missing · implants · impacted/unerupted · teeth with open findings; then one badge per
open condition type with the number of teeth (`Caries · 3`), or "No open findings".
