# Tasks: Appointment Management

**Input**: `/specs/007-appointments/` (spec, plan R1–R9)

## Phase 1: Setup
- [X] T001 Schema: enums (`AppointmentType/Status/Priority/Source`, `WaitlistPreferredTime/Status`), `Appointment` typed columns + `rescheduled_from` + §19 indexes, `ProviderSchedule`, `WaitlistEntry`, `Patient.no_show_count`
- [X] T002 Migration `20260922120000_appointments` (guards, in-place casts, sequence, tables, indexes); no drift
- [X] T003 [P] `shared/time.ts` (minutes, overlap, weekday/date helpers, org-timezone "now") and `shared/cache.ts` (remember/invalidatePrefix)
- [X] T004 [P] Server + client locale keys (en/ar)

## Phase 2: Foundational
- [X] T005 `provider` module: list providers, get/put schedule (validation vs branch hours, overlap), constants/validator/controller/routes
- [X] T006 `appointment.constants.ts` (enums, TRANSITIONS, fields), `appointment.repository.ts` (CRUD, conflicts, calendar, nextNumber, patient no-show increment), `appointment.availability.ts` (pipeline + slots)
- [X] T007 `appointment.service.ts` (book, update w/ locking, transitions, cancel, no-show, reschedule, list/calendar/slots with own scope + cache), validator, controller, routes
- [X] T008 `waitlist` module (CRUD, lazy expiry, transitions)
- [X] T009 Mount routes in `app.ts`; audit registry; patient payload `no_show_flag` (amended 2026-11-06, DOC-02: the provider-schedule write was not in the registry as built; it is self-audited now - `provider.service.ts:73-90`, `audit.registry.ts:271-272`)

## Phase 3: US1–US2 — booking + state machine
- [X] T010 Tests `tests/appointments/{slots,booking,transitions}.test.ts`
## Phase 4: US3 — calendar + own scope
- [X] T011 Tests `tests/appointments/calendar.test.ts`; matrix/auth-matrix/enums tests updated
## Phase 5: US4–US5 — waitlist + providers
- [X] T012 Tests `tests/appointments/{waitlist,providers}.test.ts`
## Phase 6: Client
- [X] T013 `api/{appointments,waitlist,providers}.ts`; `components/appointments/*`; `pages/{Appointments,Waitlist}.tsx`; routes + nav; AdminUsers schedule dialog
- [X] T014 Client tests
## Phase 7: Polish
- [X] T015 Deploy migration; suites/lint/builds; docs (`phases.md`, `specs/README.md`, constitution drift, `CLAUDE.md`, `docs/status-report.md`)
