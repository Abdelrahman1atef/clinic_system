# Endpoint Contracts: Front-Desk Intake (020)

**Common behaviour for every route:**
- Every response uses the `utils/response.ts` envelope.
- Validation errors are 400 with field errors.
- Parents are scoped by the organisation of their branch and by the caller's scope. A foreign, unknown or
  out-of-scope appointment answers 404 `errors.appointment_not_found`; a visit answers 404
  `errors.encounter_not_found` (both existing keys).
- An intake response carries intake fields only (data-model *Response shapes*). No appointment, visit or patient
  clinical field is included.

| Method & path | Permission | Notes |
|---|---|---|
| `GET /api/v1/appointments/:appointmentId/intake` | appointments:read **and** (encounters:record_intake **or** encounters:read) | 200 with the intake, or `data: null` when none is recorded. Recorded as a `read` of `visit_intake` when one is returned. |
| `PUT /api/v1/appointments/:appointmentId/intake` | appointments:read **and** encounters:record_intake | Record or replace. See *Saving*. |
| `GET /api/v1/encounters/:encounterId/intake` | encounters:read | 200 with the visit's intake (research R2), or `data: null`. A sensitive read of the visit. |
| `PUT /api/v1/encounters/:encounterId/intake` | encounters:read **and** encounters:record_intake | Record or replace. See *Saving*. |
| `GET /api/v1/follow-ups` | follow_ups:read | See *Follow-up list*. |

## Saving (`PUT …/intake`)

**Body** (the whole intake; an omitted field or `null` clears the value):

```json
{ "systolic": 120, "diastolic": 80, "pulse": 72, "respiratory_rate": 16, "temperature": 36.8,
  "oxygen_saturation": 98, "blood_glucose": 110, "glucose_timing": "fasting",
  "weight": 74.5, "height": 172, "notes": null }
```

**Validation (400, field errors):**
- A value outside its range (data-model *Ranges*) or with too many decimals: `validation.out_of_range` with
  `{ min, max }` on that field.
- `diastolic` not lower than `systolic`: `validation.diastolic_below_systolic` on `diastolic`.
- `glucose_timing` other than `fasting` / `random`: `validation.invalid_value`.
- `notes` longer than 1000: `validation.max_length`.
- No value and no note: 400 `errors.intake_empty`.

**State checks (409):**

| Parent | Allowed when | Otherwise |
|---|---|---|
| Appointment | status `scheduled`, `confirmed` or `checked_in` and `date` is the branch's today; or status `in_progress` | `errors.intake_not_editable` |
| Visit | status `in_progress` | `errors.intake_not_editable` |
| Either | the patient is `active` | `errors.patient_inactive` |

**Scope:**
- Own scope (the Doctor): the appointment's or visit's provider must be the caller; otherwise 404.
- The Assistant reaches the in-progress visits of their branch (research R4).
- The Receptionist has no `encounters:read`, so the visit routes answer 403.

**Result:** 200 (replace) or 201 (first save) with the intake and `bmi`, message `messages.intake_saved`.
`glucose_timing` is `random` when `blood_glucose` is present and no timing was sent, and `null` when
`blood_glucose` is cleared. A save from a visit sets `encounter_id`.

**Audit:** recorded by the service as `create` or `update` of `visit_intake` with a per-field diff. A save that
changes nothing records nothing. The audit middleware skips these routes (research R6).

## Follow-up list (`GET /follow-ups`)

**Query:** `provider_id?` (uuid), `not_booked?` (boolean), `older?` (boolean), `skip?`, `take?` (default 20,
max 100).

**Rows** (`FollowUpRow`, data-model): completed visits with `follow_up_needed`, without the rows that are left
out:
- the patient is inactive or deceased;
- a later completed visit of the same patient with the same provider exists (the follow-up is done);
- unless `older=true`: the follow-up date, or without one the visit date, is more than 12 months before today.

**Fields:**
- `booking` is the patient's earliest `scheduled` or `confirmed` appointment with that provider dated today or
  later, or `null`.
- `overdue` is true when `follow_up_date` is before today.
- No complaint, note (other than the follow-up note), finding, procedure, chart or plan field is returned.

**Order:** `follow_up_date` ascending, rows without a date last, then patient name.

**Scope:** own scope returns only rows whose provider is the caller, and ignores a different `provider_id`.

**Response:** 200 `{ items, total, skip, take }`.

## Test registration

- `server/tests/architecture/auth-matrix.test.ts` `CONTRACT`: the five routes.
- `server/tests/rbac/matrix.test.ts` `ROUTES`:

| Route | `permission` |
|---|---|
| GET appointment intake | `'appointments:read'` (every default role that reads appointments also holds `record_intake`; the custom-role case is in `appointment-intake.test.ts`) |
| PUT appointment intake | `['appointments:read', 'encounters:record_intake']` |
| GET visit intake | `'encounters:read'` |
| PUT visit intake | `['encounters:read', 'encounters:record_intake']` |
| GET follow-ups | `'follow_ups:read'` |

`MatrixCtx` gains `appointmentId` (a checked-in appointment of today for the fixture patient).
