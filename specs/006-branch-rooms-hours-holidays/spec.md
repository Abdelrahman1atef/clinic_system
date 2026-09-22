# Feature Specification: Branch Rooms, Working Hours and Holidays

**Feature Branch**: `006-branch-rooms-hours-holidays`

**Created**: 2026-09-22

**Status**: Ready for planning

**Input**: User description: "Branch rooms, working hours and holidays — implements Spec §5 Module 1 (Room, WorkingHours, Holiday entities; business rules 2–7; the rooms, working-hours and holidays endpoints); covers phases.md Phase 1 "Admin — Rooms, Working Hours, Holidays". Include validation that break times fall inside opening hours and that working-hour ranges do not overlap, soft-delete for rooms, and an admin settings UI for all three."

**Spec sections implemented**: §5 Module 1 — Room / WorkingHours / Holiday entities, business rules 2 (one main branch), 3 (branch soft-delete blocked by active patients/appointments), 4 (no overlapping ranges per day), 5 (break inside opening hours), 6 (holidays block bookings — data ready for 007), 7 (room capacity); the nine rooms/working-hours/holidays endpoints; §20 rows Branch Read (all) / Branch Write (Owner, Admin); App. A typed enums for Room; §19 timestamps.

**phases.md items covered**: Phase 1 "Admin — Rooms, Working Hours, Holidays"; retires the constitution drift "Room enums free text" and "Branch.code DB constraint".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Administrators describe the branch (Priority: P1)

An owner or admin opens *Branch settings*, sees the organisation's branches, and for the selected branch manages its rooms (name, code, type, capacity, status, notes), its weekly opening hours (one or more ranges per weekday, each with an optional break) and its holidays (date, name, yearly recurrence). Everything is validated: no overlapping ranges on a day, breaks inside the range, unique room codes per branch, no duplicate holiday dates.

**Why this priority**: appointments (007) cannot compute available slots or block holidays without this data.

**Independent Test**: create a room, set Sunday 09:00–13:00 with a 11:00–11:30 break and 16:00–20:00, add a holiday; read them back; try an overlapping 12:00–17:00 range → refused.

**Acceptance Scenarios**:

1. **Given** the branch, **When** an admin posts a room `{ name: "Chair 1", code: "C1", type: "exam", capacity: 1 }`, **Then** 201 and it appears in `GET /branches/:id/rooms`; a second room with code `C1` → 409.
2. **Given** working hours Sunday 09:00–13:00, **When** posting Sunday 12:00–17:00, **Then** 400 "overlaps an existing range"; posting Sunday 13:00–17:00 → 201 (touching ranges allowed).
3. **Given** a range 09:00–13:00, **When** its break is 08:30–09:30 or 12:30–13:30 or break_end ≤ break_start, **Then** 400 with the offending field.
4. **Given** a holiday on 2026-09-23, **When** posting the same date again, **Then** 409; **When** deleting it, **Then** 200 and it is gone.
5. **Given** a room in use by future appointments (007+), **When** it is deleted, **Then** it is soft-deleted (`status = inactive`) and no longer offered for booking.
6. **Given** a receptionist, **When** they read rooms/hours/holidays, **Then** 200; **When** they write, **Then** 403.

---

### User Story 2 - Branch integrity rules (Priority: P2)

Exactly one branch is the main branch: marking another as main demotes the previous one; the main branch cannot be demoted directly; the first branch of an organisation becomes main automatically. Branch codes are unique per organisation at the database level. A branch with active patients or future appointments cannot be deactivated.

**Acceptance Scenarios**:

1. **Given** branches A (main) and B, **When** B is updated with `is_main: true`, **Then** B is main and A is not.
2. **Given** the only main branch, **When** updating it with `is_main: false`, **Then** 409 "one branch must remain the main branch".
3. **Given** a branch with an active patient, **When** `DELETE /branches/:id`, **Then** 409 "branch has active patients or appointments".
4. **Given** two branches with the same code in one organisation, **Then** the database refuses the second (unique index) and the API answers 409.

---

### Edge Cases

- **Closed days**: a weekday with no ranges (or `is_open: false`) means closed; `GET /branches/:id/working-hours` returns the ranges grouped per weekday 0–6 so the UI can render the whole week.
- **Overnight ranges** (end ≤ start): refused (400) — clinics close before midnight in MVP.
- **Recurring holidays**: `is_recurring = true` repeats on the same month/day every year; uniqueness applies to the stored date.
- **Past holidays**: allowed (history); the UI lists upcoming first.
- **Room capacity < 1**: refused.
- **Cross-tenant ids**: rooms/hours/holidays of another organisation's branch → 404.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `rooms.type` and `rooms.status` MUST be typed enums (`exam|procedure|general`, `active|inactive|maintenance`) converted in place with data guards; `working_hours` and `holidays` MUST gain `created_at`/`updated_at`; `branches` MUST have a unique (`organization_id`, `code`) index; `holidays` unique (`branch_id`, `date`).
- **FR-002**: Endpoints per §5: `POST/GET /branches/:id/rooms`, `PUT/DELETE /rooms/:id` (soft delete → inactive); `POST/GET /branches/:id/working-hours`, `PUT /working-hours/:id`, plus `DELETE /working-hours/:id` (extension, documented); `POST/GET /branches/:id/holidays`, `DELETE /holidays/:id`. Reads need `branches:read`, writes `branches:write`; all scoped to the caller's organisation.
- **FR-003**: Working-hour validation: `HH:mm` 24-hour strings, `end_time > start_time`, no overlap with other ranges of the same branch+day (touching allowed), break both-or-none and strictly inside the range.
- **FR-004**: Room validation: name required (≤100), optional code (≤20, unique per branch, 409), type/status enums, capacity integer ≥ 1 (default 1), notes ≤ 1000.
- **FR-005**: Holiday validation: name required, date ISO, unique per branch (409), `is_recurring` boolean.
- **FR-006**: Branch rules: first branch of an organisation is main; `is_main: true` demotes the others atomically; demoting the last main → 409; `DELETE` blocked (409) while the branch has active patients or appointments dated today or later.
- **FR-007**: The audit registry MUST cover rooms, working hours and holidays (create/update/delete entries).
- **FR-008**: Client: *Branch settings* page under Administration (visible with `branches:read`, editing with `branches:write`) with a branch selector, a Branches table (create/edit incl. main flag), Rooms table + modal, a weekly Working-hours editor (ranges per day, add/remove, break fields), Holidays table + add modal + delete confirm; every string in `en` and `ar`.

### Key Entities

- **Room** (`rooms`): typed `type`/`status`, soft delete via status.
- **WorkingHours** (`working_hours`): `day_of_week` 0–6, `start_time`/`end_time`/`break_*` as `HH:mm`.
- **Holiday** (`holidays`): unique per branch and date.

## Success Criteria *(mandatory)*

- **SC-001**: Server tests cover every FR-002 endpoint, all FR-003/004/005 validation branches, FR-006 rules, permissions for all six roles (matrix extended), tenant isolation.
- **SC-002**: The migration converts existing room rows in place (guards) with no drift.
- **SC-003**: Client tests cover the page in both languages: room create, hours add/overlap error display, holiday add/delete, write controls hidden for readers.
