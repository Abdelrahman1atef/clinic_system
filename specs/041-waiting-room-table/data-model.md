# Data model: Waiting-room table (041)

Migration `20261024120000_waiting_room_table` (additive; no back-fill).

## Appointment (`appointments`, extended)

| Column | Type | Rule |
|---|---|---|
| `ticket_number` | `INTEGER NULL` | Set once by trigger `appointments_ticket_fill` when `check_in_time` is non-null and the ticket is null: next of counter `ticket:<branch_id>:<date>` (rule 24). Never updated by the app. |
| `checked_in_by` | `UUID NULL` (a plain user id, as `cancelled_by` — no database link) | The user whose action first gave the appointment its `check_in_time` (rule 25). |
| `called_at` | `TIMESTAMPTZ NULL` | Time of the last call (rule 26). |
| `called_by` | `UUID NULL` (plain user id) | Who made the last call. |
| `call_count` | `INTEGER NOT NULL DEFAULT 0` | Calls so far; + 1 per call. |

- **Index**: `UNIQUE (branch_id, date, ticket_number) WHERE ticket_number IS NOT NULL` — FR-002.
- **Index**: `(branch_id, date, called_at DESC) WHERE called_at IS NOT NULL` — the calls feed.
- **Counter**: `sequence_counters (organization_id, name = 'ticket:<branch uuid>:<YYYY-MM-DD>')` — one row per branch-day;
  the existing unique `(organization_id, name)` gives the per-row lock.
- **States**: no new status. *Call* is allowed only in `checked_in`; arrival = the first non-null `check_in_time`
  (`awaiting_payment`, `checked_in`, or `in_progress` straight from a booking / walk-in visit).

## Branch (`branches`, extended)

| Column | Type | Rule |
|---|---|---|
| `call_mode` | enum `CallMode { table, sound, display }`, `NOT NULL DEFAULT 'table'` | Owner/Admin through `PUT /branches/:id` (rule 26). |

## Payment (existing, read only)

`payments.received_by` → `users` is the recorder of each payment of the check-in invoice (`invoices.appointment_id`), shown as
`fee_payments` to Payments Read holders.

## User preference (existing JSON, new key)

`users.preferences.waiting_view` — enum `table` (default when absent) | `cards`; validated in `PREFERENCE_RULES`.

## Board card (Today, derived)

`appointment.ticket_number`, `appointment.called_at`, `appointment.call_count`, `checked_in_by` (`{ id, name, name_ar,
employee_number }` or null), `fee_payments` (array or null — see contracts/endpoints.md); the Today answer adds `call_mode`.
Plain ids (no FK) follow `cancelled_by` / `no_show_marked_by`: two more relations to `users` would force naming every
appointment ↔ user relation in the schema, and the board resolves the names in one look-up.
