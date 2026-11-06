# Implementation Plan: Compact diagnosis workspace

**Branch**: `064-compact-diagnosis` | **Date**: 2026-11-03 | **Spec**: [spec.md](spec.md)

## Summary

Presentation of existing patient, visit, intake and coverage data. Company discount means existing `discount`, as
clarified by the owner. Implement within `client/`; preserve the permission boundary and all financial semantics.
Follow the Spec Kit artifact sequence manually as permitted by AGENTS.md §4.

## Technical Context

- TypeScript 6, React 19, Vite 8, Tailwind 4; React Router, react-i18next and existing `@clinic/ui` exports.
- Existing `patientsApi.get`, `coverageApi.get` and `ImageAvatar`/`useImageUrl`; no server contract or storage change.
- Vitest and React Testing Library, existing `Encounter.051.test.tsx` fixture/mocks and image/intake tests.
- One existing screen. No new dependency, route, permission, schema, security control or billing code.
- Target widths 390/1366 px; RTL/LTR and both themes; current client bundle budget remains binding.

## Constitution Check

- [ ] I: Apply the proposed MVP §9 rule 16 presentation amendment after the overlapping 063 branch is resolved.
  This is a pending prerequisite, not a waived gate. §§7/9/12/20 otherwise support the existing records and permissions.
- [X] II: The existing Phase 6 doctor's visit flow (051) is the roadmap parent; planned 064 row stays unchecked.
- [X] III: Reuse existing EN/AR coverage and patient labels; add paired keys only if existing wording cannot serve.
- [X] IV: Use kit Card, Modal, Button and ImageAvatar; tokens only, logical spacing, base grid column.
- [X] V: API envelope unchanged; reads use existing API modules.
- [X] VI: Stories 1-3: no server or persistence changes. Story 4 (added 2026-11-06): one additive column and one service function in the encounter module (repository for the reads); layer boundaries retained.
- [X] VII: Patients Read gates extra reads and policy details; no new permission or audit requirement.
- [X] VIII: Existing tenant-scoped endpoints only; no new table or background work (Story 4 adds a column to `organizations` and two fields to an existing read).
- [X] IX: Acceptance tests are specified below; execution remains pending. No test/clinical check may be weakened.
- [X] Dependencies: none added. No migration, public endpoint, logging or secret change.
- [X] 1.3/1.4: Entitlements, clinical read scopes, support restrictions and tenancy remain unchanged.

Re-evaluate the first gate and the entire checklist after design is reflected in the MVP spec, before implementation.

## Structure and ownership

- `client/src/pages/Encounter.tsx`: connect read-only context and consolidate strip; keep page-owned clinical drafts.
- `client/src/components/encounters/VisitContextCards.tsx` (if extraction is warranted): patient and visit presentation,
  coverage loading/error state and read-only policy Modal. Receive existing page actions rather than copying logic.
- `client/src/components/patients/PatientStrip.tsx`: optional clinical-context-only display with the default unchanged
  for other clinical screens, or extract/reuse its clinical context through an equally focused component.
- `client/src/components/intake/EncounterIntakeCard.tsx` and `IntakeValues.tsx`: compact presentation option for this
  screen, with default behavior unchanged for other callers; keep only one loader/dialog.
- `client/src/test/pages/Encounter.051.test.tsx`: new regression cases followed by the updated superseded layout
  expectations after the MVP amendment. Add focused context-card tests if extracted.
- Feature documents: spec, plan, research, data model, UI contract, tasks and quickstart.

## Implementation strategy

1. Resolve the MVP/global documentation and locale overlaps with 063 and audit-f2; re-run conflict checks.
2. Apply the requested presentation amendment and add the unchecked roadmap/index rows.
3. Run new regression cases during the permitted test window; confirm failures reflect missing layout/avatar/context.
4. Load optional patient photo and coverage only for Patients Read, independently of encounter loading. Ignore stale
   responses on route change. Keep loading/error separate from successful null; never infer cash on failure.
5. Consolidate the two existing cards and clinical context. Preserve age/name/date helpers, hub link, appointment
   action, active courses, incomplete marker, read-only notice and existing case/reopen/cancel controls.
6. Show recorded coverage and insurance details, reusing existing coverage formatting and status helpers.
7. Present intake compactly below context and arrange the consultation grid; retain note saving and stale-write guard.
8. Complete acceptance tests, relevant existing tests, full client gate and visual checks; record exact results.
9. Complete the feature documentation, planner review if required for the MVP amendment, then merge with --no-ff.

## Constraints and current stop

At preparation time, 2026-11-03 09:10 UTC = 11:10 Cairo, AGENTS.md §3 forbids Jest/Vitest, typecheck, build, browser
walk and dev servers until 18:00 Cairo. Only documentation and test source preparation are performed. No test has
been run red or green and no application code is changed. `063-clinic-einvoicing` overlaps MVP/global feature docs
and both translation files; `bugfix/audit-f2-e2e` overlaps translation files. Keep these untouched until resolved.

## Complexity Tracking

No exception proposed. Existing API reads and UI primitives suffice. A separate company-agreement model is unnecessary
for the clarified request and would exceed this presentation scope.
