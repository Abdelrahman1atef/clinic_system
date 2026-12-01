# Feature 071 — Open details from record rows

Owner approval: 2026-11-24. Targets the interaction rules in MVP §3 and applies the existing detail access in §§7–12, 16, 20 and 25.

## User stories

1. **US1 — Clinic records.** From a record list or table, activate the row to reach its existing detail view or dialog in one click.
2. **US2 — Operator records.** Open authorized tenant, subscription, invoice and other record details from their rows.
3. **US3 — Independent actions.** Select, edit, print, open a menu or follow a different link inside a row without activating its details.

## Rules and acceptance

- A row has one designated, existing detail destination. Data-only rows and aggregates without details stay static.
- Preserve the destination's existing access checks, route state, and any back-navigation behavior.
- Keep an accessible native link or button as the keyboard equivalent. Preserve table semantics, text selection and nested controls.
- Verify the interaction in both Arabic and English, on desktop and narrow screens. Every migrated row type has an identified detail action or an explicit reason it remains static.
