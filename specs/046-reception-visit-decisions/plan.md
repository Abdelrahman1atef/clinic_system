# Implementation Plan: Reception and Visit Decisions (CLN-03, CLN-12, CLN-14)

**Branch**: `046-reception-visit-decisions` | **Spec**: [spec.md](./spec.md) | **MVP**: v1.44 (§8 rules 24, 28–31; §9 rule
25; §18; §21 Appointment 5, 11–13) — v1.43 is feature 045 (three-decimal currencies, on its own branch).

## Technical approach

### Server
- **Migration `…_reception_decisions`** (additive): `appointments.early_from_date DATE NULL`; `encounters.reopened_at
  TIMESTAMPTZ NULL`, `encounters.reopened_by UUID NULL` (FK users, SET NULL). No data step.
- **Early check-in** (`appointment.service.ts` `transition` for `checked_in`, controller `checkIn` reads `early`):
  - date ≠ organisation today and not `early` → 409 `appointment.not_today` `{ date }`.
  - `early` → `moveToToday(existing)`: start = now (walk-in rule: `min(now, LAST_MINUTE_OF_DAY-1)`), end = start +
    `duration`, `room_id` null, `early_from_date` = old date, `ticket_number` null — written in the same
    `updateFromStatus` as the arrival (so the ticket trigger numbers it on today); overlap with the provider's other
    bookings today (`findProviderBookings` with `excludeId`) → warning `appointment.early_overlap`; `announce('updated',
    updated, actor, previousOf(existing))`.
  - Payment: the check-in gate seam gets `{ force: true }` for an early arrival — `checkInPaymentDue` ignores
    `checkin_payment_required` then (still requires a fee above 0 and an unsatisfied invoice).
  - `admitUnpaid`: `early_from_date` set → 409 `appointment.early_payment_required`.
  - Controller answers `{ ...appointment, warnings }` (as walk-in).
- **No-show**: controller `noShow` reads `early`; start in the future (date + start_time, organisation time zone) and
  not `early` → 409 `appointment.no_show_early` `{ date, time }`.
- **Undo no-show**: `POST /:id/undo-no-show` → `undoNoShow`: status must be `no_show`; `repo.undoNoShow` = one transaction:
  update `where {id, status: no_show}` → `scheduled`, clear `no_show_marked_by`; `patients.no_show_count =
  GREATEST(no_show_count - 1, 0)`. `PUT status: scheduled` from no_show also decrements (inside `updateLocked`).
  Transition table: `no_show: ['scheduled']` already allows it.
- **Rule 24 amendment**: any update that changes `date` clears `ticket_number` (PUT move, early check-in, bulk move) —
  in `updateLocked` / the early move / the bulk move data.
- **Reopen**: `encounter.service.reopenEncounter` drops the appointment transition and sets `reopened_at`, `reopened_by`;
  `ENCOUNTER_SOURCES.in_progress` loses `completed` (docblock updated). `LIST_INCLUDE` / timeline select carry the two
  columns + reopener's name; timeline item gets `edited_after_completion: { at, by }` (patient timeline item shape gains an
  optional `flags` field).
- **Bulk reschedule**: new `appointment.bulk.ts` (service file, no Prisma) + route `POST /appointments/bulk-reschedule`
  (before `/:id` routes; `requirePermission('appointments','update')` + full-scope check in the service; Messages Send
  checked in the service when `notify`). Steps: load the provider's appointments of the day among `appointment_ids`
  (others → `skipped: not_selectable`); for `move`, for each in time order compute the target (`target_provider_id ??
  provider_id`, `target_date ?? date`, same start / duration) and run the booking checks used by `updateAppointment`
  (`assertBookable` + clash against the target provider's bookings including earlier moves of this run); preview stops
  there; apply writes each through `repo.updateLocked` (same id; ticket cleared; audit entry per appointment with
  `appointment.bulk_reschedule`), `cancel` through the transition with the reason. Doctor notices: per-item `announce` is
  suppressed (`announce` option `quiet`); one summary notification to the original provider (if not the actor) and to the
  target provider (`appointment.bulk_moved` / `appointment.bulk_cancelled`, count and day). Messages: `notify` → per
  patient `messageService.sendFirstAvailable({ patient_id, template_type, custom_message, related })` — the clinic's
  channels in order WhatsApp → SMS → e-mail, the first that is available, allowed by consent and has a recipient, with the
  default template of that type, channel and the patient's language; failures counted, never stop the run.
  Audit: the path is self-audited (`audit.registry.ts` selfAudited entry) — one appointment update per item.
- **i18n**: `appointment.not_today`, `appointment.early_overlap`, `appointment.early_payment_required`,
  `appointment.no_show_early`, bulk refusal keys reuse the booking ones; notification keys; en + ar.

### Client
- `api/appointments.ts`: `checkIn(id, { early })` → `Appointment & { warnings? }`, `noShow(id, { early })`,
  `undoNoShow(id)`, `bulkReschedule(body)`; `ApiError` code checks for `appointment.not_today` / `no_show_early`.
- `AppointmentDialog.tsx`: *Check in* on another day → `EarlyCheckInDialog` (date, moves to today, payment first;
  *Check in today*); *No-show* before its time → confirm; *Undo no-show*; *Let in without payment* hidden when
  `early_from_date`. Today board actions follow the same rules (`useTodayActions`).
- Visit: `pages/Encounter.tsx` badge *Edited after completion* (who, when) beside the status; `hub/VisitsTab`,
  `PatientVisitHistory`, `TimelineTab` show the mark.
- Appointments day view: `CalendarGrid` provider column header action *Reschedule day* (Appointments Update full scope)
  → `BulkRescheduleDialog` (ticked list, action move / cancel, target doctor + date, reason, notify + text, *Check* =
  preview with fits / refusals, *Move n* / *Cancel n*, result summary with the skipped ones linked).

## Tests first (each seen failing on `master`)
- Server: `tests/appointments/early-check-in.test.ts` (409 without confirm; move to today, ticket of today, early_from_date,
  warning on overlap; payment forced with the setting off; admit-unpaid refused; nothing to pay → checked in; visit start
  refused while awaiting), `tests/appointments/no-show-undo.test.ts` (early no-show 409, undo lowers the count, floor 0,
  PUT re-book lowers it), `tests/encounters/reopen-keeps-appointment.test.ts` (appointment stays completed through reopen
  and re-complete; reopened_at/by on detail, list, timeline), `tests/appointments/bulk-reschedule.test.ts` (preview writes
  nothing; move to another doctor same times; move to another day; a clash / day off / holiday skipped with its key;
  cancel with reason; notify sends messages and counts unreachable patients; one notice per doctor; own scope refused;
  foreign or other-day ids skipped), `tests/appointments/ticket-date-move.test.ts` (a re-dated appointment with a ticket
  gets a new one on arrival — no unique clash). Route fixtures / audit registry tests updated.
- Client: AppointmentDialog early check-in warning and retry, no-show confirm, undo; Encounter badge; TimelineTab mark;
  BulkRescheduleDialog preview / apply / result.

## Constitution Check
| Principle | Status |
|---|---|
| I. Spec first — MVP v1.44 §8 rules 28–31, rule 24 note, §9 rule 25, §18, §21 before code | ✅ |
| II. Roadmap — phases.md audit Wave 2 (046) | ✅ |
| III. Bilingual — every new string en + ar | ✅ |
| IV. Design system — kit components only | ✅ |
| V. Layering — Prisma in repositories; bulk logic in a service file | ✅ |
| VI. Migrations — additive, `migrate dev` | ✅ |
| VII. Tenancy — organisation scope on every look-up; bulk ids filtered by provider, day, organisation | ✅ |
| VIII. Audit — every move / cancel / undo audited | ✅ |
| IX. Tests first | ✅ |
