# Tasks: Payment Before the Waiting Room (039)

**Input**: spec.md, plan.md, quickstart.md in `specs/039-payment-before-waiting-room/`

**Phase order (owner rule, as in 036–038)**: Setup → **Tests** (written first, run red) → **Build** (server, then client) →
Polish → gate. Story labels: [US1] payment before the waiting room, [US2] the clinic's rule, [US3] let in without payment.
Work in `D:\Programing\Projects\clinic_system-039` (branch `039-payment-before-waiting-room`). Server tests use
`DATABASE_URL` = `server/.env.test`'s with `clinic_system_039_test` and `REDIS_DB=10`,
`node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit <file>`, one file at a time; never
two runners at once; `npm run db:roles` in the main tree after every run (the global setup resets the shared role passwords).

## Phase 1: Setup

- [ ] T001 `npm ci` (root, `server/`), `npx prisma generate`
- [ ] T002 `server/prisma/schema.prisma`: `AppointmentStatus.awaiting_payment` (between `confirmed` and `checked_in`), `enum
  CheckinPaymentRule { full_share any_amount }`, `Organization.checkin_payment_required Boolean @default(true)`,
  `Organization.checkin_payment_rule CheckinPaymentRule @default(full_share)`, `Appointment.unpaid_admission_reason String? @db.Text`
- [ ] T003 Migrations `20261023130000_appointment_status_awaiting_payment` (`ALTER TYPE "AppointmentStatus" ADD VALUE IF NOT
  EXISTS 'awaiting_payment' BEFORE 'checked_in';` alone) and `20261023140000_checkin_payment` (enum + columns), header
  comments citing MVP v1.35; `node scripts/check-migration-safety.mjs`; `npx prisma generate`
- [ ] T004 [P] Client types only (tests compile): `client/src/api/appointments.ts` status + transitions + `admitUnpaid`,
  `TodayStats.awaiting_payment`, `VisitCategoryInfo.checkin_payment_required`; `client/src/api/billing-settings.ts` the two
  fields; `client/src/api/reports.ts` status + dashboard `awaiting_payment`

## Phase 2: Tests — written first, must fail

- [ ] T005 [P] [US1] New `server/tests/billing/checkin-payment.test.ts`: check-in → `awaiting_payment` (setting on, fee 200,
  `check_in_time` set, message *awaiting payment*); → `checked_in` with the setting off, with fee 0, for another day, with a
  check-in invoice already paid; `full_share`: part payment keeps awaiting, the rest admits (audit `update` naming the
  invoice); `any_amount`: a part payment admits; an issued check-in invoice with patient share 0 (100 % discount) admits;
  cancelling the draft keeps awaiting; a visit cannot start from `awaiting_payment` (409); `POST /check-in` on an awaiting
  appointment → 409 `appointment.payment_required` while due, `checked_in` once not due; the board card's group status and
  `GET /appointments/visit-category` `checkin_payment_required`
- [ ] T006 [P] [US3] New `server/tests/appointments/admit-unpaid.test.ts`: no reason / 2 characters → 400; reason → 200
  `checked_in`, `unpaid_admission_reason` stored, audit `update` with the status and reason diff; from `scheduled` /
  `checked_in` → 409; a doctor of another provider's appointment → 404 (own scope); a user without Appointments Update → 403
- [ ] T007 [P] [US1] Extend `server/tests/appointments/transitions.test.ts` (the table with `awaiting_payment`; no-show and
  cancel from it; it keeps the slot), `server/tests/workspace/today-stats.test.ts` (`awaiting_payment` counted, not
  waiting), `server/tests/reports/appointments.test.ts` (`by_status.awaiting_payment`, not closed when past),
  `server/tests/reports/dashboard.test.ts` (`appointments.awaiting_payment`), `server/tests/billing/math.test.ts` +
  `tests/fixtures/billing-reference.json` (`checkInPaymentSatisfied` cases), `server/tests/intake/appointment-intake.test.ts`
  (the desk records the intake of an awaiting appointment)
- [ ] T008 [P] [US2] Extend `server/tests/billing/services.test.ts` (billing settings `checkin_payment_required` true /
  `checkin_payment_rule` `full_share` by default, saved, `bogus` → 422, the audit diff)
- [ ] T009 [P] [US3] `server/tests/rbac/matrix.test.ts` and `server/tests/architecture/auth-matrix.test.ts`: `POST
  /appointments/:id/admit-unpaid` behind Appointments Update
- [ ] T010 [P] [US1] Client: `client/src/test/components/appointments/todayGroups.test.ts` (group order, `awaiting_payment`
  group and timer, presence rank), `TodayCard.awaiting.test.tsx` (*Take payment* creates the check-in invoice when missing and
  opens the payment dialog; *Let in without payment* needs a reason; no *Check in* on an awaiting card; plain *Check in*
  toast says *awaiting payment*), `client/src/test/api/appointments.test.ts` (canTransition table)
- [ ] T011 [P] [US2] Client: `client/src/test/pages/AdminBillingSettings.test.tsx` (switch + *Amount due* select, hidden
  when off, sent on save)
- [ ] T012 [P] [US1] Client: `client/src/test/components/appointments/WalkInCheckInDialog.test.tsx` (rule on: the box is
  ticked and cannot be cleared, the payment dialog opens after the check-in; an `awaiting_payment` answer always hands the
  invoice to `onPay`); `client/src/test/components/billing/math.test.ts` fixture cases
- [ ] T013 Red run: the new and extended files one at a time — confirm they fail for the expected reasons; note below

## Phase 3: Build — server

- [ ] T014 [US1] `server/src/shared/checkin-payment.ts` (seam) and `server/src/shared/billing-math.ts`
  `checkInPaymentSatisfied`
- [ ] T015 [US1] `server/src/modules/appointment/appointment.constants.ts` (TRANSITIONS, BLOCKING_STATUSES), `appointment.service.ts`
  (`transition` asks the seam on a check-in; `admitUnpaid`; `admitAfterPayment`; re-book clears the reason),
  `appointment.controller.ts` (message by the answer's status, `admitUnpaid`), `appointment.routes.ts` +
  `appointment.validator.ts` (`validateAdmitUnpaid`), `appointment.repository.ts` (upcoming statuses),
  `appointment.today.ts` (stats `awaiting_payment`)
- [ ] T016 [US1] `server/src/modules/invoice/invoice.service.ts`: `checkInFee`, `checkInPaymentDue`, `admitIfPaid` after
  `issueInvoice`; `CHECK_IN_BILLABLE` + `awaiting_payment`; `invoice.repository.ts` settings select;
  `invoice.hooks.ts` registers the seam; `server/src/modules/payment/payment.service.ts` `createPayment` → `admitIfPaid`
- [ ] T017 [US2] `server/src/modules/billing-settings/*` the two settings (select, service fields, validator, audit diff)
- [ ] T018 [US1] Status lists: `intake.constants.ts`, `encounter.repository.ts` booked pairs + organisation select,
  `encounter.visit-category.ts` (`checkin_payment_required`), `patient.coverage.repository.ts` BOOKED,
  `report.appointments.ts` (statuses, open), `report.dashboard.ts` (`awaiting_payment`)
- [ ] T019 Server copy `server/src/config/locales/{en,ar}/translation.json`: `messages.appointment_awaiting_payment`,
  `messages.appointment_admitted_unpaid`, `appointment.payment_required`, `reports.statuses.awaiting_payment`
- [ ] T020 Server green: T005–T009 files and the touched folders one file at a time; `npm run typecheck`, `npm run lint`

## Phase 4: Build — client

- [ ] T021 [US1] `client/src/api/appointments.ts` mirror, `client/src/components/billing/math.ts` mirror,
  `client/src/components/appointments/todayGroups.ts` (group, order, timer, rank), `checkIn.ts` (toast by the answer)
- [ ] T022 [US1][US3] `client/src/components/appointments/AdmitUnpaidDialog.tsx` (NEW), `TodayCard.tsx` (awaiting card:
  *Take payment*, *Let in without payment*, *No-show*), `AppointmentDialog.tsx` (same two actions, no *Check in* while
  awaiting), `pages/Appointments.tsx` (calendar check-in and toast), `CalendarGrid.tsx` (variant, block)
- [ ] T023 [US1] `WalkInCheckInDialog.tsx` (required collection when the rule applies)
- [ ] T024 [US2] `client/src/pages/AdminBillingSettings.tsx` (`Toggle` + `Select`)
- [ ] T025 [US1] Lists: `components/patients/hub/{AppointmentsTab,OverviewTab}.tsx`, `components/intake/intake.ts`,
  `components/reports/AppointmentsTab.tsx`, `reports/businessReportData.ts`, `components/dashboard/{TodayStats,TodayAtAGlance}.tsx`
- [ ] T026 Client copy `client/public/locales/{en,ar}/translation.json`: status, group, stats, glance, card actions, dialog,
  settings, toasts
- [ ] T027 Client green: T010–T012 files + the touched component/page tests, locales, tokens, design-system; `npm run
  typecheck`, `npm run lint`, `npm run build:check`

## Phase 5: Polish

- [ ] T028 [P] Stories `docs/user-stories-and-workflows.md` + `.ar.md`: §2 lifecycle, US-REC-04 (awaiting payment, *Take
  payment*, *Let in without payment*), US-REC-09/11, US-ADM-04 (the two settings)
- [ ] T029 [P] Docs: `phases.md` (Phase 6 item), `specs/README.md` row 039, `docs/status-report.md` (feature-log row +
  hand-off), `docs/todo-later.md` (owner: confirm the default ON), `CLAUDE.md` `# 039` block
- [ ] T030 Gate (one runner at a time): server appointments, cycle, billing files touched, intake, reports/appointments +
  csv-export + dashboard, workspace/today-stats, rbac, architecture/auth-matrix + migrations + migration-safety,
  migrations, encounters/create, the new files; client touched tests + api + locales + tokens; typecheck / lint /
  build:check both; numbers in `quickstart.md` and the status report

## Dependencies

- T001 → T002 → T003 → T004 → Phase 2 (T005–T012 in parallel) → T013 (red) → Phase 3 (T014 → T015 → T016; T017, T018
  independent; T019 → T020) → Phase 4 (T021 → T022–T025; T026 before T027) → Phase 5.
- US1 is the MVP; US2 needs the two columns of T002; US3 needs the status of T002.

## Notes

- Red run, green runs and deviations are recorded here at the end.
