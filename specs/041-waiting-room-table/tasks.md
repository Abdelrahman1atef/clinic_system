# Tasks: Waiting-room table (041)

**Input**: `specs/041-waiting-room-table/` — plan.md, spec.md, research.md (R1–R10), data-model.md, contracts/, quickstart.md
**Tests**: requested (constitution IX; owner rule as in 036/037 — a separate *Tests* phase written first and run red, then a
*Build* phase, server before client).

**Format**: `[ID] [P?] [Story] Description` — `[P]` = different files, no dependency on an unfinished task.

Worktree: `D:\Programing\Projects\clinic_system-041`. Server tests: database `clinic_system_041_test`, `REDIS_DB=9`,
`TEST_DB_ROLE_PASSWORD=clinic_app` (never the gate's `clinic_system_final_test` / Redis 12). One test runner at a time.

## Phase 1: Setup

- [ ] T001 Add to `server/prisma/schema.prisma`: enum `CallMode { table sound display }`; `Branch.call_mode CallMode @default(table)`;
  `Appointment.ticket_number Int?`, `checked_in_by String? @db.Uuid` (relation `AppointmentCheckedInBy` to `User`, `onDelete: SetNull`),
  `called_at DateTime? @db.Timestamptz`, `called_by String? @db.Uuid` (relation `AppointmentCalledBy`, `onDelete: SetNull`),
  `call_count Int @default(0)`; back-relations on `User` — edit only those lines (never `prisma format` the file)
- [ ] T002 Write `server/prisma/migrations/20261024120000_waiting_room_table/migration.sql`: the enum and columns; FKs `ON DELETE SET NULL`;
  `CREATE UNIQUE INDEX appointments_branch_date_ticket_key ON appointments (branch_id, date, ticket_number) WHERE ticket_number IS NOT NULL`;
  `CREATE INDEX appointments_calls_idx ON appointments (branch_id, date, called_at DESC) WHERE called_at IS NOT NULL`;
  function + `BEFORE INSERT OR UPDATE OF check_in_time` trigger `appointments_ticket_fill` — when `NEW.check_in_time IS NOT NULL AND
  NEW.ticket_number IS NULL`: upsert `sequence_counters (organization_id, name = 'ticket:' || NEW.branch_id || ':' || to_char(NEW.date, 'YYYY-MM-DD'))`
  `ON CONFLICT DO UPDATE SET value = value + 1 RETURNING value` into `NEW.ticket_number` (research R1); additive only
- [ ] T003 Generate the client (`npx prisma generate`, API stopped), apply to the dev database (`npx prisma migrate deploy`) and run
  `node scripts/check-migration-safety.mjs` in `server/`
- [ ] T004 [P] Add `waiting_view: { kind: 'enum', values: ['table', 'cards'] }` to `PREFERENCE_RULES` in `server/src/modules/user/user.constants.ts`
  and the matching key to `client/src/preferences/store.ts`

## Phase 2: Tests (written first — must fail)

### US1 — tickets

- [ ] T005 [P] [US1] `server/tests/waiting-room/tickets.test.ts`: first arrival of a branch-day → 1, next → 2; another branch → its own 1;
  another day → 1; *Awaiting payment* arrival gets a ticket and keeps it after payment; walk-in check-in and a doctor's start straight
  from a booking get tickets; re-book after no-show keeps the ticket; 20 parallel check-ins → 20 distinct consecutive tickets;
  an appointment without arrival has `ticket_number = null`
- [ ] T006 [P] [US1] same file: `checked_in_by` = the checking-in user (desk, walk-in, start from booking); unchanged by later actions

### US2 — table

- [ ] T007 [P] [US2] `server/tests/waiting-room/board.test.ts`: `GET /appointments/today` cards carry `appointment.ticket_number`,
  `called_at`, `call_count`, `checked_in_by { id, names, employee_number }`; the answer carries `call_mode`
- [ ] T008 [P] [US2] `client/src/test/components/appointments/WaitingTable.test.tsx`: rows ordered by ticket (none last by arrival),
  every column, filter chips with counts, action icons by state and permission with accessible names, *More* menu, past day → no actions,
  Arabic render
- [ ] T009 [P] [US2] `client/src/test/components/dashboard/WaitingList.view.test.tsx`: *Table / Cards* switch, default table, the choice
  saved as `waiting_view` and restored; *Not arrived* and *No-show / Cancelled* stay as cards below the table
- [ ] T010 [P] [US2] `client/src/test/components/appointments/useTodayActions.test.tsx`: the hook returns the same actions the card shows
  per status (pins the refactor)

### US3 — call

- [ ] T011 [P] [US3] `server/tests/waiting-room/call.test.ts`: `POST /appointments/:id/call` on Checked-in → 200, `called_at`, `called_by`,
  `call_count` 1 then 2, status unchanged; any other status → 409 `appointment.not_callable`, nothing written; doctor own scope → 404 for
  another's; accountant → 403; audit entry `update` with the call fields
- [ ] T012 [P] [US3] `client/src/test/components/appointments/callAction.test.tsx`: *Call* on a waiting row (table and card) calls the API,
  shows *Called hh:mm* then ×2; no *Call* at the desk or in the chair

### US4 — who checked in, who took the fee

- [ ] T013 [P] [US4] `server/tests/waiting-room/fee-payments.test.ts`: two payments by two users and a refund on the check-in invoice →
  `fee_payments` oldest first with recorder `{ id, names, employee_number }` and kinds; doctor (no Payments Read) → `null`; a payment on the
  visit's own invoice is not listed; no check-in invoice → `[]`
- [ ] T014 [P] [US4] `client/src/test/components/appointments/WaitingTable.fee.test.tsx`: *Checked in by* name · code; *Fee taken by* first
  recorder +1 popover with every payment; column absent when `fee_payments` is `null`

### US5 — call mode, sound, hall screen

- [ ] T015 [P] [US5] `server/tests/waiting-room/calls-feed.test.ts`: `GET /appointments/calls` newest first, ≤ 20, the branch-day only,
  `call_mode`, **no patient key anywhere in the answer**, own scope narrows, another organisation's branch → 404; `PUT /branches/:id`
  `call_mode` Owner/Admin ok, invalid value 400, receptionist 403
- [ ] T016 [P] [US5] `client/src/test/pages/WaitingDisplay.test.tsx`: latest call large + previous five, no patient name rendered,
  *Start* enables sound, mode not `display` → off message, polls (fake timers)
- [ ] T017 [P] [US5] `client/src/test/components/appointments/useCallWatcher.test.tsx`: in `sound` mode a new call by someone else chimes
  once and reloads; own call and `table` mode → no chime; hidden tab → no poll
- [ ] T018 [P] [US5] extend `client/src/test/pages/AdminBranchSettings.test.tsx`: *Calling patients* card, three choices, saves `call_mode`,
  read-only without Branches Write
- [ ] T019 Add the new routes to `server/tests/rbac/matrix.test.ts` (call: appointments:update; calls: appointments:read) and
  `server/tests/architecture/auth-matrix.test.ts`; run Phase 2 — all new tests red, existing green

## Phase 3: Build — server

- [ ] T020 [US1] `appointment.service.ts`: set `checked_in_by = actor.id` with `check_in_time` in `transition` (new arrival only) and
  `applyEncounterTransition` (when `check_in_time` was null); the walk-in visit insert sets it; repository selects return `ticket_number`,
  `checked_in_by`, call fields (`server/src/modules/appointment/appointment.repository.ts`)
- [ ] T021 [US2] `appointment.today.ts` + `appointment.repository.ts` (board select): card fields `ticket_number`, `called_at`,
  `call_count`, `checked_in_by` (names + `employee_number`); Today answer `call_mode` from the branch
- [ ] T022 [US3] `POST /appointments/:id/call`: validator, controller, route (`requirePermission('appointments','update')`), service
  `callPatient` (scope via `getAppointment`, status `checked_in` else 409 `appointment.not_callable`, compare-and-set update `called_at`,
  `called_by`, `call_count + 1`, cache invalidation) in `server/src/modules/appointment/`; audit registry entry for `/:id/call` as update;
  locale keys `appointment.not_callable`, `messages.patient_called` (en/ar)
- [ ] T023 [US4] `invoice.repository.ts` `findCheckInPayments(appointmentIds)` (payments + refunds of live check-in invoices with
  `received_by` user names + `employee_number`), `invoice.service.ts` `todayFeePayments`, `invoice.hooks.ts` field `fee_payments`
  (fallback `null`, loaded only with Payments Read via `permissionService.effectivePermissions`)
- [ ] T024 [US5] `appointment.calls.ts` (new) + repository query + route `GET /appointments/calls` (Appointments Read; `branch_id`,
  `date` validated; own scope narrows; selects **no patient field**); `branch.validator.ts` / `branch.service.ts` accept and return
  `call_mode`
- [ ] T025 Server green: `tests/waiting-room`, `tests/rbac`, `tests/architecture`, `tests/appointments`, `tests/billing/checkin-*`,
  `npm run typecheck`, `npm run lint`

## Phase 4: Build — client

- [ ] T026 [US2] `client/src/api/appointments.ts` (+ `api/branches.ts`): card types (`ticket_number`, `called_at`, `call_count`,
  `checked_in_by`, `fee_payments`), `TodayAnswer.call_mode`, `call(id)`, `calls(params)`, `Branch.call_mode`
- [ ] T027 [US2] Extract `TodayCard`'s actions into `client/src/components/appointments/useTodayActions.tsx` (descriptors + dialogs);
  `TodayCard.tsx` renders them unchanged, adds the ticket and *Called hh:mm* chips
- [ ] T028 [US2] `client/src/components/appointments/WaitingTable.tsx` (lazy): columns, filters with counts, icon actions with labels
  (kit `Button iconOnly` + `Popover`), *More* menu, past-day read-only, sticky first columns + horizontal scroll, Arabic mirroring
- [ ] T029 [US2] `client/src/components/dashboard/WaitingList.tsx`: *Table / Cards* switch (`waiting_view`), table of arrived
  appointments, *Not arrived* and *No-show / Cancelled* card lists below; locale keys `waiting.*` (en/ar)
- [ ] T030 [US3] *Call* descriptor in `useTodayActions` (Checked-in, Appointments Update) → `call(id)`, toast, reload
- [ ] T031 [US4] *Checked in by* and *Fee taken by* (+n popover) cells in `WaitingTable.tsx`; cards show *Checked in by* in the details
- [ ] T032 [US5] `client/src/components/appointments/callSound.ts` (Web Audio two-tone chime, first-interaction guard) and
  `useCallWatcher.ts` (5 s poll in `sound`/`display`, pause when hidden, chime for others' new calls, reload the board)
- [ ] T033 [US5] `client/src/pages/WaitingDisplay.tsx` (lazy route `/waiting-display` in `client/src/App.tsx`, RequirePermission
  appointments:read, no app shell): *Start*, latest call large, five previous, off message, 5 s poll; locale keys `waiting_display.*`
- [ ] T034 [US5] `client/src/pages/AdminBranchSettings.tsx`: *Calling patients* card (SegmentedControl, three choices with descriptions,
  link to the hall screen when `display`); locale keys `branch_settings.calls.*`
- [ ] T035 Client green: the Phase 2 client tests, existing `TodayCard*`, `Today*`, `ClinicDashboard`, `AdminBranchSettings` tests,
  `npm run typecheck`, `npm run lint`, `npm run build:check` (≤ 267 KB)

## Phase 5: Polish

- [ ] T036 [P] Stories: `docs/user-stories-and-workflows.md` + `.ar.md` — reception waiting-room story (table, tickets, call), Owner branch
  settings (call mode), a new hall-screen story; index links
- [ ] T037 [P] `docs/status-report.md` (041 row and gate numbers), `phases.md` item ticked, `docs/todo-later.md` owner items (walk with the
  tester, hall TV choice), CLAUDE.md structure line for 041
- [ ] T038 Tick the Codex entry in `docs/agents/claude-queue.md` (move to *Done* with the finishing commit and the owner's decisions)
- [ ] T039 Live check per quickstart.md in the local browser (Arabic + English, phone width)
- [ ] T040 Local gate (all workspaces), review, merge `--no-ff` into `master`, push `master` and `041-waiting-room-table`

## Dependencies

- Setup (T001–T004) → Tests (T005–T019) → Server (T020–T025) → Client (T026–T035) → Polish (T036–T040).
- US1 (tickets) underlies US2's order; US3–US5 build on the table (T027–T029). US4 needs T023's field; US5 needs T024's feed.

## Parallel examples

- Tests: T005/T006, T007, T011, T013, T015 (server, different files) and T008–T010, T012, T014, T016–T018 (client) can be written
  side by side; run them one runner at a time.
- Server build: T023 (billing) and T024 (calls feed) touch different modules.

## Implementation strategy

MVP = US1 + US2 (tickets and the table with today's actions). Then US3 (call), US4 (fee taker), US5 (call mode, sound, hall screen).
All stories ship together in this feature, behind no flag.
