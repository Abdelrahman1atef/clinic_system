# Feature Specification: Appointment Management

**Feature Branch**: `007-appointments`

**Created**: 2026-09-22

**Status**: Ready for planning

**Input**: User description: "Appointment management — implements Spec §8 Module 4 (Appointment and Waitlist entities, status state machine with the valid-transitions table, business rules 1–9, calendar views, all appointment and waitlist endpoints, Redis caching strategy), §18 state-machine summary and §21 Appointment edge cases 1–8; covers phases.md Phase 2 "Appointment CRUD", "Appointment state machine", "Calendar views (daily/weekly)", "Available slots calculation", "Conflict detection (provider + room)", "Check-in flow" and "Waitlist (basic)". Include ProviderSchedule from §6 as the source of provider availability, slot generation from service duration or provider slot_duration, blocking of bookings outside working hours / on holidays / in the past, provider and room conflict detection with Admin override, reschedule = cancel + create linked via rescheduled_from, and daily/weekly calendar UI grouped by provider or room."

**Spec sections implemented**: §8 Module 4 (entities, state machine, rules 1–9, calendar views, endpoints, caching), §6 ProviderSchedule + `/providers` endpoints and rule 6, §18 Appointment/Waitlist rows, §19 indexes for `appointments`, §20 rows Appointments (with qualifier (a) own records), §21 Appointment edge cases 1–4, 7, 8 (5 and 6 are noted for 009 / later), §22 "Book, confirm, check-in, complete, cancel, no-show, calendar views".

**phases.md items covered**: Phase 2 "Appointment CRUD", "Appointment state machine", "Calendar views (daily/weekly)", "Available slots calculation", "Conflict detection (provider + room)", "Check-in flow", "Waitlist (basic)".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Receptionist books a valid appointment (Priority: P1)

The receptionist picks a patient, a provider and a date; the system shows the free slots for that provider (branch hours minus breaks, provider schedule, holidays, existing bookings) and the receptionist picks one, optionally a room and a service. The booking is refused when it would fall outside working hours, on a holiday, outside the provider's schedule, in the past, on top of another appointment of the same provider, or in a room that is already full — each with a clear message.

**Independent Test**: set branch hours Sun 09:00–13:00 and a provider schedule Sun 09:00–12:00 (30-min slots); slots for Sunday = 09:00, 09:30, …, 11:30; book 10:00; slots no longer include 10:00; booking 10:00 again → 409; booking 12:30 → 400 (outside provider schedule); booking on a holiday → 400.

**Acceptance Scenarios**:

1. **Given** the setup above, **When** `GET /appointments/slots?provider_id&date`, **Then** the exact list of free 30-minute slots is returned.
2. **Given** a free slot, **When** booking it, **Then** 201 with `appointment_number` `APT-00001`-style, `end_time` computed from the duration (service duration → provider slot_duration → 30), status `scheduled`.
3. **Given** a taken slot, **When** a receptionist books it, **Then** 409 "provider already booked"; **When** an admin books it with `override_conflicts: true`, **Then** 201 (rule 3).
4. **Given** a room with capacity 1 already booked at that time, **When** booking with that room, **Then** 409 "room occupied"; capacity 2 → allowed once more.
5. **Given** a past date/time, a holiday, a closed weekday or a break, **Then** 400 with the matching message.
6. **Given** an inactive patient/provider/room or one from another branch/organisation, **Then** 400/404.

---

### User Story 2 - The appointment moves through its states (Priority: P1)

Front desk confirms, checks the patient in, the doctor starts and completes; cancellations need a reason; no-shows are marked and counted on the patient; cancelled and no-show appointments can be re-booked. Invalid moves are refused.

**Acceptance Scenarios**:

1. **Given** `scheduled`, **When** `PUT { status: confirmed }`, **Then** `confirmed`; **When** `POST /check-in`, **Then** `checked_in` with `check_in_time` set; **When** `POST /start`, **Then** `in_progress`; **When** `POST /complete`, **Then** `completed` with `check_out_time` set.
2. **Given** `scheduled` or `confirmed`, **When** `DELETE` without `cancellation_reason`, **Then** 400; with a reason → `cancelled`, `cancelled_by` set.
3. **Given** `in_progress`, **When** `DELETE` or `POST /no-show`, **Then** 409 "invalid transition".
4. **Given** `confirmed`, **When** `POST /no-show`, **Then** `no_show`, `no_show_marked_by` set, the patient's `no_show_count` increments; three or more → the patient payload carries `no_show_flag: true`.
5. **Given** `cancelled` or `no_show`, **When** `PUT { status: scheduled }`, **Then** re-booked (validations re-run).
6. **Given** `POST /:id/reschedule { date, start_time }`, **Then** the old appointment is `cancelled` (reason "rescheduled") and a new one is created with `rescheduled_from` = old id.
7. **Given** a stale `updated_at` in a `PUT`, **Then** 409 "modified by someone else".

---

### User Story 3 - Staff see the day and the week (Priority: P1)

The appointments page shows a day grid (providers as columns, time as rows) or a week grid for one provider, coloured by status, with navigation by date and quick actions on each appointment; the list view filters by date range, provider, room, patient and status. Doctors and assistants only see their own appointments (§20 qualifier a).

**Acceptance Scenarios**:

1. **Given** `GET /appointments/calendar?view=day&date=`, **Then** appointments of that date grouped by provider (or by room with `group_by=room`) with patient and provider names.
2. **Given** `view=week&provider_id`, **Then** the seven days Sunday–Saturday of that week for the provider.
3. **Given** a doctor's token, **When** listing or viewing the calendar, **Then** only their appointments appear regardless of filters.
4. **Given** the page in Arabic, **Then** day names, statuses and actions are Arabic and the grid mirrors.

---

### User Story 4 - Waitlist (Priority: P2)

A patient who cannot get a slot is added to the waitlist with preferences; the front desk works the list (contacted, booked, removed); entries past their preferred date expire automatically.

**Acceptance Scenarios**:

1. **Given** `POST /waitlist`, **Then** 201 with status `waiting`, priority 0.
2. **Given** `PUT /waitlist/:id { status: contacted }`, **Then** updated; `booked` allowed after `contacted` or `waiting`.
3. **Given** an entry whose `preferred_date` passed, **When** the list is fetched, **Then** its status reads `expired`.
4. **Given** `DELETE /waitlist/:id`, **Then** removed.

---

### User Story 5 - Provider schedules (Priority: P2)

Admins (or the provider themselves) set the provider's weekly availability per branch; ranges must fall inside the branch working hours (§6 rule 6). Providers without a schedule are treated as available during branch hours.

**Acceptance Scenarios**:

1. **Given** `PUT /providers/:id/schedule` with ranges, **Then** the weekly schedule is replaced; a range outside branch hours → 400.
2. **Given** `GET /providers`, **Then** active providers of the organisation; `GET /providers/:id/schedule` returns the ranges.

### Edge Cases

- **Provider with no schedule rows**: available during branch working hours (documented assumption).
- **Override**: `override_conflicts` skips only the provider double-booking check and only for Owner/Admin; holidays/hours/past are never overridable.
- **Duration not a multiple of the slot step**: slots are generated at `slot_duration` steps and a slot is offered only if the full duration fits before the next blocker.
- **Concurrency**: two bookings of the same slot race — the second fails the conflict check (re-checked inside the create transaction).
- **Caching**: today's list per branch and slots are cached in Redis for 60 s and invalidated on every appointment write of that branch.
- **Room omitted**: no room check; room can be assigned later via PUT.
- **Bulk reschedule (edge case 5)** and **walk-in encounters (6)** are handled in 009 (encounters) and a later bulk action; noted in phases.md.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Typed enums for appointment `type`, `status`, `priority`, `source`, waitlist `preferred_time`, `status`; `appointments.rescheduled_from` (self FK); §19 indexes; `provider_schedules` and `waitlist_entries` tables; `patients.no_show_count`; a Postgres sequence for `appointment_number` (`APT-` + 5 digits).
- **FR-002**: Booking validation per §8 rule 1 and §21 1–3, 7: not in the past, not on a holiday (exact or recurring), inside a branch working-hours range and outside its break, inside a provider schedule range (or branch hours when the provider has none), no overlapping non-terminal appointment for the provider (unless Owner/Admin override), room occupancy below capacity.
- **FR-003**: Duration = explicit `duration` → service `duration` → provider `slot_duration` → 30; `end_time` computed.
- **FR-004**: State machine exactly as the §8 table; check-in/complete stamp times; cancel requires a reason and records `cancelled_by`; no-show records `no_show_marked_by`, increments the patient's counter; re-book from cancelled/no_show re-validates.
- **FR-005**: Reschedule = cancel + create linked by `rescheduled_from`; optimistic locking via `updated_at`.
- **FR-006**: Endpoints per §8 (list with filters + pagination, create, get, update, delete=cancel, check-in, start, complete, no-show, reschedule, calendar, slots; waitlist CRUD) plus §6 `/providers`, `/providers/:id/schedule` (GET/PUT). Permissions per §20 with the `own` qualifier applied to reads/updates for doctors and assistants.
- **FR-007**: Redis cache for today's branch list and slot lists (TTL 60 s) invalidated on writes.
- **FR-008**: Audit registry covers appointments, waitlist, provider schedules; sensitive read not required.
  > **Amended 2026-11-06 (DOC-02):** As built in 007 the provider-schedule write was not audited (the audit register's DOC-SPEC-A-15 finding); it is now (audit AUDT-01 / B4): `providerService.setSchedule` records an `update` of `provider_schedule` with the before and after schedule (`server/src/modules/provider/provider.service.ts:73-90`), listed as self-audited in `modules/audit/audit.registry.ts:271-272`.
- **FR-009**: Client: *Appointments* page (day grid by provider/room, week grid by provider, list filters, status colours, actions), *Book appointment* dialog with patient search, provider, date, slot picker, room/type/priority/notes, *Reschedule* and *Cancel* dialogs, *Waitlist* page, provider *Schedule* editor in Admin → Users; en + ar.

### Success Criteria *(mandatory)*

- **SC-001**: Server tests cover slots generation, every FR-002 refusal, override, room capacity, duration fallback, the complete transition table (valid and invalid), cancel/no-show side effects, reschedule linkage, optimistic locking, own-scope filtering, waitlist lifecycle incl. expiry, provider schedule validation, permissions for all roles.
- **SC-002**: Migration converts existing appointment rows in place with guards; no drift.
- **SC-003**: Client tests cover the day/week grids, booking flow with slots, transition actions, waitlist, schedule editor, Arabic.
