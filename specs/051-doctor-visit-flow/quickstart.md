# Quickstart and gate log: Doctor's Visit Flow (051)

**Branch**: `051-doctor-visit-flow` (stacked on 050 → 049 → 048 → 047 → 046, with master's 045) | **MVP**: v1.49

## Gate (AGENTS.md §3) — not run yet

The writing agent had no test runner (low memory; another worktree's gate was running). Every row below is the owner's
next step; record the numbers here and in `docs/status-report.md` (GATE051).

| Step | Command (from the folder) | Result |
|---|---|---|
| Prisma | `server: npm run prisma:migrate -- --name doctor_visit_flow` is already written by hand (`20261029120000_doctor_visit_flow`) — run `npx prisma migrate deploy` + `npx prisma generate` on the test database | not run |
| Migration safety | `server: node scripts/check-migration-safety.mjs` (additive: no `rollback-safe` note needed) | not run |
| Server typecheck / lint | `server: npm run typecheck`, `npm run lint` | not run |
| Server tests, red first on 050 | `tests/encounters/procedure-diagnosis.test.ts`, `tests/encounters/procedure-quantity.test.ts`, `tests/modules/organization-diagnosis-setting.test.ts` | not run |
| Server tests, changed | `tests/encounters/procedures.test.ts`, `tests/billing/invoice-from-visit.test.ts`, `tests/cli/demo-clinic.test.ts`, `tests/cli/demo-showcase.test.ts` | not run |
| Server tests, unchanged | `tests/encounters/*`, `tests/billing/*` (per file), `tests/architecture/{rls,tenant-tables,tenant-scope,migrations,migration-safety,naming,layering,envelope}.test.ts`, `tests/migrations`, `tests/rbac`, `tests/locales` | not run |
| Client typecheck / lint | `client: npm run typecheck`, `npm run lint` | not run |
| Client tests, new | `test/components/appointments/useTodayActions.051.test.tsx`, `test/pages/Encounter.051.test.tsx`, `test/pages/AdminOrg.diagnosis.test.tsx`, `test/components/encounters/{DiagnosisPicker,ProcedureDialog.diagnosis}.test.tsx` | not run |
| Client tests, changed | `visitSteps`, `VisitSummaryCard`, `EncounterFindingsCard`, `PatientVisitHistory`, `ProcedureDialog.teeth`, `VisitServicesCard`, `WaitingTable`, `TodayCard.awaiting`, `AppointmentDialog.021`, `PreVisitPanel`, `pages/{Today,ClinicDashboard,PatientHub,Appointments,Encounter,Encounter.021,Encounter.invoice}`, `help/content` | not run |
| Client shards + bundle | `client: npx vitest run --maxWorkers=1 --shard=k/4` (k = 1…4), `npm run build:check` | not run |
| e2e | `e2e: npx playwright test` (`critical-path` *Open visit* → *Diagnosis* → auto-picked *For diagnosis* → *Close visit*; `arabic` «فتح الزيارة» / «إغلاق الزيارة») | not run |
| Layout | 390 px and 1366 px: the waiting-room filters, the *Diagnosis* section, the *Visits* rows with their photo button | not run |

## Walk (as `clinic_app`, English and Arabic)

1. As the Doctor, a checked-in patient: *Open visit* on the waiting-room row → the visit opens on *Diagnosis* (intake,
   complaint, signs and symptoms, notes, diagnosis).
2. Record a diagnosis on tooth 30; *Services → Add procedure*, teeth `30, 31`: *For diagnosis* is pre-picked, *Quantity:
   2 (one per tooth)*; save → two rows with *Tooth* and *Linked to*.
3. *Close visit* on the row → *Confirm* → the row moves to *Closed visits (1)*; *Open visit* there opens it read-only.
4. Owner: *Organization → Services need a diagnosis* on; a new visit without a diagnosis: *Add procedure* warns, *Add
   diagnosis* records one in place; saving without one is refused. Removing a linked diagnosis is refused until its
   service is cancelled.
5. *Visits*: a first visit lists itself as *This visit*; *Add photo or X-ray* on an earlier row files the X-ray there.
