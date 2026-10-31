# Plan — 059 A doctor reopens their own finished visit

**Branch**: `059-doctor-reopen-visits` · **Spec**: `spec.md` · Lane 3 (merge only on the owner's "merge").

## Summary

`reopenEncounter` stops refusing own scope: it resolves the visit through `getEncounterForAction`, which already answers 404
for another doctor's visit under own scope (research R4), then runs the unchanged transition (`completed → in_progress`,
`reopened_at` / `reopened_by`). Route, validator, audit registry and billing behaviour (supplementary invoice, §12 rule 39) are
untouched. The client offers *Reopen visit* where the API would allow it: the visit page and a *Closed visits* row.

## Constitution check

No migration, no new endpoint, no new permission pair (Encounters Update already exists with scope). Tokens-only styling, en +
ar keys added as twins, no new response shape. Audit: the existing reopen write is already audited.

## Changes

- Server `encounter.service.ts reopenEncounter`: drop `if (scope !== 'all') throw forbidden`.
- Client `pages/Encounter.tsx`: Reopen shown when completed and (full Encounters Update, or Encounters Update and the visit's
  provider is the signed-in user). `components/appointments/useTodayActions.tsx`: `reopen_visit` action + confirmation modal
  (`showReopenVisit` = completed visit, Encounters Update, own or full scope); `encounter.reopen_confirm` now names the
  supplementary-invoice effect.
- Locales en + ar: `today.reopen_visit_title`, `today.visit_reopened`, reworded `encounter.reopen_confirm`.
- Docs: MVP §9 rules 9 / 25, v1.50 sentence, §20 note, §21 Encounter 2, state-machine table (version number assigned at merge).

## Tests

Server `tests/encounters/workflow.test.ts` (replaces the 013 "doctor gets 403" assertion): own doctor 200, another doctor 404,
assistant 403, Owner 200, cancelled 409. Client `Encounter.test.tsx` (own doctor / another doctor / admin) and
`useTodayActions.051.test.tsx` (row action with confirmation; not on another doctor's or an open visit). Existing
`reopen-keeps-appointment` and supplementary-invoice tests must stay green.
