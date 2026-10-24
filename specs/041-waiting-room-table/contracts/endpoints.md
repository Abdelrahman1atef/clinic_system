# Contracts — endpoints (041)

All under `/api/v1`, JWT, the standard envelope (`utils/response.ts`), errors localised (`req.t()`).

## `POST /appointments/:id/call` — call a waiting patient (rule 26)

- Permission: **Appointments Update** with its scope (a doctor's own appointments; another's → 404 as for any update).
- Body: none.
- 200 → the appointment (serialised as other appointment answers) with `called_at`, `called_by`, `call_count`;
  message `messages.patient_called`.
- 409 `appointment.not_callable` when the status is not `checked_in` (nothing written).
- 409 `errors.stale_update` when the status changed in between (compare-and-set).
- Audit: an appointment `update` (fields `called_at`, `called_by`, `call_count`).

## `GET /appointments/calls?branch_id=&date=` — calls feed (hall page, chime)

- Permission: **Appointments Read** (own scope narrows to the provider). `branch_id` defaults to the user's branch, `date`
  (YYYY-MM-DD) to the clinic's today.
- 200 →
  ```json
  {
    "call_mode": "table | sound | display",
    "calls": [
      { "appointment_id": "uuid", "ticket_number": 7, "called_at": "ISO", "call_count": 2, "called_by_id": "uuid",
        "provider": { "id": "uuid", "first_name": "…", "last_name": "…", "first_name_ar": "…", "last_name_ar": "…" },
        "room": { "id": "uuid", "name": "Room 1" } }
    ]
  }
  ```
  newest `called_at` first, at most 20, the given branch-day. **No patient field of any kind.**
- 404 `errors.branch_not_found` for a branch of another organisation.

## `GET /appointments/today` — board (rule 18, extended)

Answer adds `call_mode` (the board branch's mode). Each card adds:

| Field | Shape | Who |
|---|---|---|
| `appointment.ticket_number` | `number \| null` | every reader |
| `appointment.called_at`, `appointment.call_count` | `ISO \| null`, `number` | every reader |
| `checked_in_by` | `{ id, first_name, last_name, first_name_ar, last_name_ar, employee_number } \| null` | every reader |
| `fee_payments` | `[{ id, kind: 'payment' \| 'refund', amount, payment_method, paid_at, received_by: { id, first_name, last_name, first_name_ar, last_name_ar, employee_number } \| null }] \| null` | **Payments Read** only; otherwise `null` |

`fee_payments` = the payments and refunds of the appointment's live check-in invoice, oldest first; `[]` when it has none.

## `PUT /branches/:id` — branch settings (extended)

- Body may carry `call_mode` ∈ `table | sound | display` (400 otherwise). Permission unchanged (**Branches Write** — Owner,
  Admin). Audited as a branch update. `GET /branches/:id` and the list answer `call_mode`.

## `PATCH /users/me/preferences` — preference (extended)

- New key `waiting_view` ∈ `table | cards` (`null` removes it → table).
