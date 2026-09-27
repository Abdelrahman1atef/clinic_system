# API Contract Changes: Audit Bug Fixes (013)

No new routes. Six existing endpoints change behaviour, and the §20 matrix is unchanged for all of them. All
responses keep the standard envelope (`utils/response.ts`), and every message is a translation key resolved with
`req.t()`.

## 1. `POST /api/v1/appointments/:id/check-in` — MVP v1.5 §8 (B007-2)

| Before | After |
|---|---|
| `scheduled` → **409** `errors.invalid_transition` | `scheduled` → **200** `messages.appointment_checked_in`, `status: 'checked_in'`, `check_in_time` set |
| `confirmed` → 200 | unchanged |
| `checked_in`, `in_progress`, `completed`, `cancelled`, `no_show` → 409 | unchanged |

The permission is the same (`appointments:update`, with the doctor's own-scope). The audit entry is `update
appointment` with a status diff, as before.

## 2. Patient phone matching — MVP v1.5 §7 rule 3 (B008-1)

In the three endpoints below, the phone matches through `phone_normalized`, derived with the country of the
**effective branch**: `branch_id` from the query or body, else the caller's branch. The raw `phone contains q` arm
is kept as a fallback.

| Endpoint | Change |
|---|---|
| `GET /patients/search?q=` | Any input with at least 6 digits (`0501234567`, `+966 50 123 4567`, `966501234567`, `050-123-4567`, `501234567`) finds a patient stored as `+966501234567`. |
| `POST /patients/search` `{ q }` | Same as above. |
| `GET /patients/duplicates?phone&first_name&last_name` | The phone is compared by canonical equality, organisation-wide. |
| `POST /patients` → `possible_duplicates` | Same canonical equality. |

- **Validation** (`POST /patients`, `PUT /patients/:id`, and every `phone()` field): the pattern
  `^\+?[0-9]{8,15}$` is tested after removing spaces, `-`, `.`, `(` and `)`. The value is stored as typed.
- **Responses** never include `phone_normalized`.

## 3. `POST /api/v1/patients/search` — status `all` (B008-4); audit (K1)

- `status` accepts `active | inactive | deceased | all`.
  - `all` returns every status.
  - A missing `status` still means `active`.
  - Any other value returns **400** `validation.invalid_value`.
- It is **no longer audited**. Before, it produced a `create patient` entry. `POST /patients` is still audited as
  a create.

## 4. `PUT /api/v1/patients/:id` — validation hardening (B008-2)

| Field | Before | After |
|---|---|---|
| `first_name` / `last_name` = `""` | 400 with the max-length message | 400 `validation.required` on the field |
| `phone` = `null` | **500** (NOT NULL violation) | 400 `validation.required` on `phone` |
| `phone` = `"+966 50 123 4567"` | 400 `validation.phone_format` | 200; `phone_normalized` recomputed |
| minor patient, `emergency_contact_name: null` | passed (fell back to the stored value) | 400, the same minor rule as on create |

Unchanged: `status` and `branch_id` still cannot be updated. The audit entry is `update patient` with a
before/after diff that never contains `phone_normalized`.

## 5. `POST /api/v1/rooms`, `PUT /api/v1/rooms/:id` — inactive code clash (B006-3)

| Case | Before | After |
|---|---|---|
| The code is taken by an **active** room | 409 `errors.room_code_taken` | unchanged |
| The code is taken by an **inactive** room | 409 `errors.room_code_taken` | 409 `errors.room_code_inactive` ("An inactive room already uses this code. Show inactive rooms and reactivate it.") |

Reactivation already works: `PUT /rooms/:id { "status": "active" }` returns 200.

## 6. `PUT /api/v1/treatment-plans/:id` — discount refusal on the field (B011-2)

The discount can still be over `total_estimated`, and that is still refused with **409**
`errors.plan_discount_exceeds_total`, with the same status and message. The body now carries
`error: [{ field: 'total_discount', message }]`, so the form shows it on the field.

`GET /treatment-plans/:id`: phases tied on `sort_order` are ordered by `phase_number` (deterministic).

## 7. `POST /api/v1/auth/login` — scopes in the user payload (B009-2)

`data.user.scopes` is added, for example `{ "encounters:update": "own", "patients:read": "all", … }`. It uses the
same keys as `data.user.permissions`. It is informational for the UI only; the server still resolves grants on
every request. `POST /auth/refresh` is unchanged (it returns no user).

## Unchanged endpoints the client now uses (reference)

| Client fix | Endpoint |
|---|---|
| Edit patient (B008-2) | `PUT /patients/:id` |
| Appointment list (B007-3) | `GET /appointments?from&to&provider_id&room_id&patient_id&status&skip&take` |
| My schedule (B007-4) | `GET/PUT /providers/:id/schedule` (self-edit already allowed) |
| Reactivate room (B006-3) | `GET /branches/:id/rooms?include_inactive=true`, `PUT /rooms/:id` |
| Cancel procedure (B009-5) | `PUT /procedures/:id { status: 'cancelled' }` |
| Resume visit (B009-4) | `POST /encounters { appointment_id }` → 409 `error.encounter_id` |
| Today's appointment on the profile (B009-7) | `GET /appointments?patient_id&provider_id&date` |
| Cancel plan item (B011-1) | `PUT /planned-procedures/:id { status: 'cancelled' }` |
| Reorder phases (B011-3) | `PUT /treatment-phases/:id { sort_order }` |
| Plans by patient (B011-4) | `GET /treatment-plans?patient_id=` |
| Chart type on initialise (B010-3) | `POST /patients/:id/dental-chart { chart_type }` |
| Entity/user history (B004-2) | `GET /audit-logs/entity/:type/:id`, `GET /audit-logs?user_id=` |
| Sign out everywhere (B005-1) | `POST /auth/logout { refresh_token, all: true }` |
