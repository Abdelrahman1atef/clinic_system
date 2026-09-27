# Implementation Plan: Workflow Shortcuts

**Branch**: `014-workflow-shortcuts` | **Date**: 2026-09-27 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/014-workflow-shortcuts/spec.md`. The audit source is
`docs/audits/2026-09-27-step-audit.md` (43 step items owned by 014, patterns P1–P6).

## Summary

Everyday tasks take fewer steps through six patterns: a header patient search and a profile section bar (P1),
one-click choices (P2), context defaults (P3), context carried between screens (P4), row and calendar-block actions
(P5) and series entry (P6). No business rule, permission or state machine changes.

**Server changes** (small):
- MVP v1.6 per-user preferences: migration `users.preferences JSONB NOT NULL DEFAULT '{}'`,
  `GET/PATCH /users/me/preferences` (self-service, validated keys, service-recorded audit), `preferences` in the login
  payload.
- Appointment payloads carry the patient's allergy, chronic-condition and medication lists.

**Client changes**:
- Kit: `SegmentedControl`, `Chip`, `FileTrigger`.
- Shared: preferences store (`preferences/store.ts`, migrates the two old browser keys), `useFieldErrors` focuses
  the first invalid field, `addMonths`, `nextInSeries`, session-return keys.
- New components: `HeaderPatientSearch`, `ProfileSectionBar`, `WaitlistEntryDialog` (extracted).
- The per-screen shortcuts listed in [contracts/ui.md](./contracts/ui.md).

The MVP spec was amended to **v1.6** before this plan (commit `5fa155c`, constitution I). Decisions R1–R16 are in
[research.md](./research.md).

## Technical Context

- **Language / versions**: server TypeScript 5.9, Express 5, Prisma 5; client TypeScript 6, React 19, React Router
  7.18 data router, Vite 8, Tailwind 4 tokens.
- **Dependencies**: none added.
- **Storage (PostgreSQL)**: one migration `<ts>_user_preferences` (`ALTER TABLE users ADD COLUMN preferences JSONB
  NOT NULL DEFAULT '{}'`) — data-preserving, no index (read by primary key only).
- **Redis**: no new keys. Appointment day-list caches carry the new patient fields after the next write/expiry
  (TTL-bounded; the fields are read-only display).
- **Browser storage**: `sessionStorage` `auth.returnTo`, `auth.lastEmail`; the old `localStorage`
  `dental.labelMode` / `dental.workView` are migrated to the account and removed.
- **Testing**: server Jest + Supertest (`clinic_system_test`, Redis DB 1) — one run at a time; client Vitest + RTL
  with the 013 data-router `renderPage`.
- **API surface**: 2 new routes, 2 additive payload changes ([contracts/endpoints.md](./contracts/endpoints.md)).
- **Targets**: SC-001 43/43 step items at or below the audit's *Next*; SC-003 visit ≤ 21 steps; SC-005 0
  offered-then-refused shortcuts; full suites green.
- **Constraints**: low-memory machine — one server Jest run at a time; `prisma generate` needs the dev server
  stopped (Windows EPERM).

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design; the result is unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities, endpoints and rules match the MVP spec | ✅ | The spec cites §3, §5–§11, §16, §20. MVP **v1.6** (commit `5fa155c`) adds `User.preferences`, the two `/users/me/preferences` routes, §6 rule 9 and the §20 note *before* this plan. No other deviation: every shortcut calls an existing endpoint with the payload the long path sends. |
| II | `phases.md` items identified | ✅ | Phase 6 "UI/UX polish" (partial) — its ⚠ progress note gains 014. |
| III | New strings keyed in `en` **and** `ar`; API messages via `req.t()` | ✅ | ~70 client keys in both languages (`locales.test` parity). The preferences validator reuses `validation.invalid_value` / `validation.required`. |
| IV | No raw form or button tags; new primitives in `components/ui/` | ✅ | `SegmentedControl`, `Chip`, `FileTrigger` live in the kit and join the gallery; `FileTrigger` is the kit's second file input (inside `components/ui`, allowed). Feature components compose the kit. |
| V | All responses through `utils/response.ts` | ✅ | The two new controllers use `successResponse`. |
| VI | Routes → controller → service → repository; a validator on every write; migration committed; typed enums | ✅ | Preferences follow the user module's layers; `PATCH` has `validatePreferences`; the migration is hand-written and committed; allowed values come from the `AppointmentSource` enum and constant lists. |
| VII | JWT + RBAC per §20; audit entries for writes | ✅ | Both routes sit behind `authenticate`; they act only on `req.user.id` (self-service per §20 v1.6 note), so no grant is involved and the §20 matrix replay is unchanged. `PATCH` records its own audit entry with a per-key diff (research R4). Every other write is an existing, already audited endpoint. |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ✅ | No new entity; the column rides on `users` (timestamps unchanged). Header search keeps the branch-scoped quick search. |
| IX | Tests for acceptance criteria, transitions and §21 edge cases | ✅ | Server tests for every preferences rule and the payload fields; client tests for each FR scenario and each edge case in the spec (stale search responses, single-draft/visit preselection, double-click check-in, series numbering). |
| — | New runtime dependencies justified | ✅ | None. |

## Project Structure

### Documentation (this feature)

```text
specs/014-workflow-shortcuts/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/endpoints.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source code (touched)

```text
server/
  prisma/schema.prisma                                   # User.preferences Json @default("{}")
  prisma/migrations/<ts>_user_preferences/migration.sql  # ADD COLUMN preferences JSONB NOT NULL DEFAULT '{}'
  src/modules/user/{user.routes,user.controller,user.service,user.repository,user.validator,user.constants(NEW)}.ts
  src/modules/auth/auth.service.ts                       # preferences in the login payload
  src/modules/appointment/appointment.repository.ts      # patient alert fields
  tests/users/preferences.test.ts (NEW), tests/architecture/auth-matrix.test.ts, tests/appointments/* (payload)
client/src/
  components/ui/{SegmentedControl,Chip,FileTrigger}.tsx (NEW), ui/index.ts
  preferences/store.ts (NEW), api/users.ts
  hooks/{useFieldErrors,useToothLabelMode}.ts
  utils/{date,series(NEW)}.ts
  context/AuthContext.tsx, App.tsx (ProtectedRoute state.from)
  layout/{TopHeader,HeaderPatientSearch(NEW)}.tsx
  components/patients/{PatientForm,ProfileSectionBar(NEW)}.tsx
  components/appointments/{BookAppointmentDialog,AppointmentDialog,CalendarGrid,ProviderScheduleDialog,WaitlistEntryDialog(NEW)}.tsx
  components/encounters/{DiagnosisDialog,ProcedureDialog}.tsx
  components/treatment-plans/{EncounterPlansCard,PlanFormDialog,PlannedProcedureDialog,PlanTeethDialog}.tsx
  components/dental/{ToothPanel,ConditionDialog,DentalChartSection}.tsx
  components/documents/{documents.ts,DocumentUploadDialog,DocumentEditDialog,DocumentViewer,PatientDocumentsSection,TeethPicker,ToothDocumentsCard,EncounterDocumentsCard}.tsx
  pages/{Login,ForgotPassword,ResetPassword,Dashboard,AddPatient,PatientsList,PatientProfile,Appointments,Waitlist,Encounters,Encounter,TreatmentPlan,AdminUsers,AdminRoles,AdminBranchSettings}.tsx
  pages/dev/Gallery.tsx                                  # the three new kit components
  test/…                                                 # per-FR cases, kit tests
client/public/locales/{en,ar}/translation.json
```

**Structure decision**: the existing web-app layout. New primitives in `components/ui`, feature components under
their feature folder, the header search under `layout/` (it is shell), the preferences store in a new `preferences/`
folder (an external store, like 013's notation hook, shared by hooks and non-React code).

## Implementation order (for `/speckit-tasks`)

1. **Foundation**: preferences migration + routes + login payload (server tests first), client preferences store and
   migration, `useToothLabelMode` on the store, kit `SegmentedControl` / `Chip` / `FileTrigger` + gallery,
   `useFieldErrors` focus, `addMonths`, `nextInSeries`.
2. **P1 stories**: US1 (header search, section bar, dashboard *New patient*, *Register and book*, *Book for this
   patient*), US2 (choice controls, tooth status on click, visits chips, patients filters).
3. **P2 stories**: US3 (defaults incl. returning patient + remembered source), US4 (session return, sign-in hints,
   follow-up chips, waitlist from booking, appointment alerts — server payload), US5 (row and block actions).
4. **P3 story**: US6 (series entry, plan with first phase, provider schedule copy).
5. **Polish**: full suites, migration rehearsal, quickstart walk with step counts, docs, merge.

## Complexity Tracking

No constitution violations to justify.
