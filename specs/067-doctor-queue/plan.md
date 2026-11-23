# Plan — 067 Doctor queue and second arrival

[Spec](spec.md) · [Tasks](tasks.md)

## Constitution check

- I–II: MVP v1.66 §8 rules 32–33 written before code; cites rules 4, 18, 22, 23, 25–27.
- III–IV: kit components only (`Button`, `Badge`, `SegmentedControl`, `Popover`, `Modal`, `Alert`), token utilities,
  logical properties, every string in `en` and `ar`.
- V–VII: no new route; two existing routes take an optional boolean (validators), errors through `AppError`, the usual
  envelope; the check-in audit entries are unchanged (the confirmed second arrival is visible in its warning).
- VIII: no schema change (reads `appointments` by `(branch_id, date, status)` — existing index).
- IX: tests first for the server rule and the client list.

## Design

- **Server** `appointment.repository.findOpenArrivals(patient, branch, date, exclude)`; `appointment.service`:
  `openArrivalsOf` + `secondArrivalCheck` used by `transition` (only when the transition is an arrival and not
  `keepDay`) and by `walkInCheckIn` (before the appointment is made; the inner transition is told it is confirmed).
  409 details `{ arrivals: [{ appointment_id, ticket_number, status, check_in_time, provider, checked_in_by }] }`.
- **Client** `api/appointments`: `checkIn` / `walkIn` take `confirmSecondArrival`; `secondArrivalsOf(error)`.
  `components/appointments/SecondArrivalNotice` (the list + two buttons) used by `WalkInCheckInDialog`,
  `useTodayActions` (check-in, check-in and pay) and `AppointmentDialog`. `components/appointments/DoctorQueue`
  (tabs, rows, main button picked from `useTodayActions`), mounted by `components/dashboard/WaitingList` for the
  doctor's board instead of the table / cards switch.
