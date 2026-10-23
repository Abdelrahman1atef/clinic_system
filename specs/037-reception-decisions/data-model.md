# Data Model: Reception Decisions (037)

One migration: `server/prisma/migrations/20261023100000_front_desk/migration.sql`.

## Invoice (changed)

| Field | Type | Rule |
|---|---|---|
| `appointment_id` | UUID, nullable, FK → `appointments(id)` ON DELETE RESTRICT | set only on a **check-in invoice**; never together with `encounter_id` or `treatment_plan_id` (service rule) |

- Index `invoices_appointment_live_key`: `UNIQUE (appointment_id) WHERE appointment_id IS NOT NULL AND status <> 'cancelled'`.
- Attribution (§15): `COALESCE(encounter.provider_id, treatment_plan.provider_id, appointment.provider_id)`.

## Patient (changed)

| Field | Type | Rule |
|---|---|---|
| `national_id_type` | enum `NationalIdType` (`national_id`, `iqama`, `passport`, `border_number`), nullable | optional; required with `national_id` when an `insurance` coverage is recorded |

## Organization (changed)

| Field | Type | Rule |
|---|---|---|
| `max_discount_pct` | Decimal(5,2), nullable | 0–100; none = no cap; edited in billing settings (Services Write) |

## Permission (data)

| Resource | Action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|---|
| `invoices` | `discount` | ✓ | ✓ | ✗ | ✗ | ✗ (switchable) | ✓ |

Data step: insert the permission row (`ON CONFLICT DO NOTHING`) and the grants of each organisation's system `owner`,
`admin` and `accountant` roles (`role_permissions.organization_id` filled by its trigger).

## Derived (no storage)

- **Visit's live invoice**: the encounter's live invoice, else the live check-in invoice of its appointment.
- **Today card** `checkin_invoice`: `{ id, status, patient_balance? }` of the appointment's live check-in invoice
  (`patient_balance` omitted for the summary scope); `consultation_fee`: the fee for the card's category (Invoices
  Create holders; `null` otherwise).
