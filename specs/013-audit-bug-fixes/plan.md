# Implementation Plan: Audit Bug Fixes

**Branch**: `013-audit-bug-fixes` | **Date**: 2026-09-27 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/013-audit-bug-fixes/spec.md`. The audit source is
`docs/audits/2026-09-27-step-audit.md`.

## Summary

This feature fixes the 50 audit bugs (7 high) and the 4 known issues from the status report. No new modules or
routes are added.

**Server changes**:
- One migration: `patients.phone_normalized`, its index, and an SQL `canonical_phone()` function with a backfill.
- A shared `shared/phone.ts`.
- The v1.5 transition Scheduled → Checked-in.
- `status=all` on patient search.
- Hardening of the patient update validation.
- An audit-registry exclusion for `POST /patients/search`.
- `scopes` in the login payload.
- An `errors.room_code_inactive` key.
- The plan-discount refusal attached to its field.
- A deterministic phase order.

**Client changes**:
- A **data router** (for the unsaved-changes guard), with a localised route error screen.
- Toasts portalled into open dialogs.
- `ApiError.details`.
- New shared pieces: a permissions-hook extension, `localToday`, tooth-notation parsing with a shared mode hook
  and `ToothNumberInput`, a documents refresh context, `PatientPicker` and `PatientForm`.
- The per-screen fixes listed in [contracts/ui.md](./contracts/ui.md).

The MVP spec was amended to **v1.5** before this plan (constitution I). The decisions are R1–R24 in
[research.md](./research.md).

## Technical Context

- **Language / versions**:
  - Server: TypeScript 5.9, Express 5, Prisma 5.
  - Client: TypeScript 6, React 19, React Router 7.18 (`react-router-dom`), Vite 8, Tailwind 4 tokens.
- **Dependencies**: no new runtime or dev dependencies.
- **Storage (PostgreSQL)**: one migration `<ts>_patient_phone_normalized`:
  - adds the column `phone_normalized TEXT`;
  - adds the index `patients_phone_normalized_idx`;
  - creates the function `canonical_phone(TEXT, TEXT)`;
  - backfills existing rows.
  - It is data-preserving: `phone` is untouched and row counts are unchanged.
- **Redis**: no new keys.
  - Patient search caches are already keyed by the raw query and invalidated on patient writes.
  - A branch-country change is deferred (research R11).
- **Testing**:
  - Server: Jest + Supertest (`clinic_system_test` DB, Redis DB 1).
  - Client: Vitest + RTL. `renderPage` moves to `createMemoryRouter`.
  - Run one server suite at a time.
- **API surface**: 0 new endpoints; 7 behaviour changes, listed in [contracts/endpoints.md](./contracts/endpoints.md).
- **Targets**:
  - SC-001: 0 of 7 high-severity bugs reproducible.
  - SC-005: 156 of 156 tooth-notation round trips.
  - SC-003: 100% of the listed phone formats match.
  - SC-010: the full suites stay green.
- **Constraints**: the machine is low on memory, so run one server Jest run at a time and never two suites against
  one Postgres.

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design; the result is unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities, endpoints and transitions match the MVP spec | ✅ | The spec cites §5–§11, §16–§18 and §20. MVP **v1.5** (commit `7ae0a08`) amends §8/§18 (Scheduled → Checked-in), §7 rule 3 (phone form) and §9 rule 10 (unsaved notes) *before* this plan. There are no other deviations. |
| II | `phases.md` items identified | ✅ | Phase 6 "UI/UX polish" and "Error handling & edge cases" (partial). Sub-bullets go under Phase 2 "Patient CRUD + Search", "Calendar views" and "Check-in flow", and Phase 3 "Procedure management", "Treatment phases & planned procedures" and "Document upload". |
| III | New strings keyed in `en` **and** `ar`; API messages via `req.t()` | ✅ | About 60 client keys and 1 server key (`errors.room_code_inactive`) are added in both languages, and `locales.test` enforces parity. K3 fixes an Arabic value. |
| IV | No raw form or button tags; new primitives in `components/ui/` | ✅ | The only primitive change is an optional `Alert` `icon` prop plus the `topLayer` store. New feature components (`PatientPicker`, `PatientForm`, `ToothNumberInput`, `UnsavedChangesPrompt`, `AppointmentList`, `LanguageToggle`) compose the kit. `<details>` is not a banned tag. The token guard is tightened (R3). |
| V | All responses through `utils/response.ts` | ✅ | There are no new routes. The discount refusal uses `AppError` with a field list, which `errorHandler` already renders. |
| VI | Routes → controller → service → repository; a validator on every write; Prisma migration committed; typed enums | ✅ | `phone.ts` is pure shared code with no Prisma. Queries stay in `patient.repository`. The migration is hand-written and data-preserving (with an SQL function, as in the `audit_logs` precedent). `status=all` is a validated constant list. |
| VII | JWT + RBAC per §20; audit entries for writes | ✅ | The matrix is unchanged. K1 removes a *false* audit entry for a read. The patient update is still audited, and `phone_normalized` is kept out of diffs. The `scopes` payload is informational only. |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ✅ | The new column is indexed. Searches stay branch-scoped and duplicates organisation-scoped. No hard deletes. |
| IX | Tests for acceptance criteria, state transitions and §21 edge cases | ✅ | The transition test covers the new edge and every refused source. Every ID has a failing-first test, or a walk-through step where only a browser can show it (FR-055). |
| — | New runtime dependencies justified | ✅ | None. |

## Project Structure

### Documentation (this feature)

```text
specs/013-audit-bug-fixes/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/endpoints.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source code (touched)

```text
server/
  prisma/schema.prisma                                   # Patient.phone_normalized + index
  prisma/migrations/<ts>_patient_phone_normalized/        # column, canonical_phone(), backfill, index
  src/shared/phone.ts                                    # NEW canonicalPhone, phoneSearchNeedle, COUNTRY_PHONE
  src/shared/validation.ts                               # phone() tolerates separators
  src/modules/patient/{constants,validator,service,repository,controller}.ts
  src/modules/appointment/appointment.constants.ts       # scheduled → checked_in
  src/modules/audit/{audit.registry,audit.constants}.ts   # unaudited sub-paths (K1)
  src/modules/auth/auth.service.ts, permission/permission.service.ts   # scopes
  src/modules/room/room.service.ts                       # room_code_inactive
  src/modules/treatment-plan/{treatment-plan.service,treatment-plan.repository}.ts
  src/config/locales/{en,ar}/translation.json
  tests/patients/phone.test.ts (NEW), timeline-duplicates, modules/patient, appointments/transitions,
  modules/branch-settings, audit/middleware, rbac/middleware, treatment-plans/items
client/src/
  App.tsx, main.tsx?                                     # data router + RouteCrashScreen
  api/{client,auth,appointments,branches,patients}.ts
  utils/date.ts (NEW)
  hooks/{usePermissions,useUnsavedChangesGuard(NEW),useToothLabelMode(NEW)}.ts
  components/{ErrorBoundary,UnsavedChangesPrompt(NEW)}.tsx
  components/ui/{Alert,Modal,Toast,Toggle}.tsx, ui/topLayer.ts (NEW)
  components/patients/{PatientPicker,PatientForm}.tsx (NEW)
  components/appointments/{BookAppointmentDialog,AppointmentDialog,AppointmentList(NEW)}.tsx
  components/encounters/{ProcedureDialog.tsx,startVisit.ts(NEW)}
  components/dental/{teeth.ts,ToothNumberInput(NEW),DentalChartSection,ToothPanel}.tsx
  components/treatment-plans/{status.ts,PlanFormDialog,PlannedProcedureDialog,AcceptPlanDialog,CompleteItemDialog,PatientPlansSection}.tsx
  components/documents/{documents.ts,DocumentsRefresh(NEW),DocumentUploadDialog,PatientDocumentsSection,EncounterDocumentsCard,ToothDocumentsCard,DocumentViewer,TeethPicker}.tsx
  layout/{AuthLayout,TopHeader,Sidebar,LanguageToggle(NEW)}.tsx
  pages/{AddPatient,EditPatient(NEW),PatientProfile,PatientsList,Appointments,Waitlist,Encounter,AdminRoles,AdminAuditLog,AdminBranchSettings,TreatmentPlan,TreatmentPlans}.tsx
  test/…                                                 # render.tsx (data router), per-ID cases
client/public/locales/{en,ar}/translation.json
```

**Structure decision**: the existing web-app layout (`server/`, `client/`). Shared client pieces go where the
project already keeps each kind: `components/ui` for primitives, `components/<feature>` for feature components,
`hooks/` for hooks, and a new `utils/` for pure helpers. `utils/` is recorded in `CLAUDE.md` when the feature
closes.

## Implementation order (for `/speckit-tasks`)

1. **Foundation**: data router + crash screen, `ApiError.details`, the `usePermissions` extensions (with server
   `scopes`), `utils/date.ts`, toast top layer, `renderPage` data router. Everything later depends on these.
2. **P1 stories** (the high bugs):
   - US1 (B007-1/2/5/6)
   - US2 (B008-1/2 + phone migration, B008-3/4/5, B001-2, K1)
   - US3 (B009-1/3/5, B010-1/2)
   - US4 (B012-1/4/5, K2)
3. **P2 stories**:
   - US5 (B009-2/4/6/7/8)
   - US6 (B007-3/4)
   - US7 (B011-*)
   - US8 (B010-3/4, B012-2/3/6/7)
4. **P3 stories**:
   - US9 (B006-*, B003-1, B004-*, B005-1)
   - US10 (B002-1, B001-1/3, K3), plus K4.
5. **Polish**:
   - Run the full suites, then lint and build.
   - Migration rehearsal on the dev DB (row counts, `migrate diff`).
   - Walk through the quickstart.
   - Docs: `phases.md`, `status-report.md`, `specs/README.md`, `CLAUDE.md`.
   - Merge.

## Complexity Tracking

No constitution violations. Two items look heavier than a bug fix and are recorded for review:

| Item | Why it's needed | Simpler alternative rejected because |
|---|---|---|
| Data-router switch in `App.tsx` (R1) | `useBlocker` is the only way to intercept in-app navigation for the unsaved-notes and unsaved-permissions guards (B009-1 high, B003-1). | `beforeunload` alone misses sidebar and Back navigation, which is exactly how notes get lost. |
| SQL `canonical_phone()` function in the migration (R11) | The backfill must run inside the migration, and Prisma migrations can't run TS. The function also allows a parity test and a later re-normalise. | A one-off TS script is a manual post-deploy step that is easy to forget, which would leave old patients unmatched (FR-008). |
