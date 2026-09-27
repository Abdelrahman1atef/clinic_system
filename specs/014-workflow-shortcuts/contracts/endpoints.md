# API Contract Changes — 014 Workflow Shortcuts

Base URL `/api/v1`. All responses use the standard envelope (`utils/response.ts`). Two new routes, two additive
payload changes. No §20 matrix change.

## New: `GET /users/me/preferences`

- **Auth**: signed in (any role). No permission grant (§6 rule 9, §20 v1.6 note).
- **200**: `{ "status": "success", "data": { "tooth_label_mode": "fdi" } }` — only known keys with valid values; `{}`
  when nothing is set.
- **401**: no or expired token.
- Not audited (a read of one's own settings).

## New: `PATCH /users/me/preferences`

- **Auth**: signed in (any role). Always acts on the caller.
- **Body**: a JSON object with 1+ keys:

  | Key | Values | `null` |
  |---|---|---|
  | `last_booking_source` | `walk_in` · `phone` · `online` · `referral` | removes the key |
  | `tooth_label_mode` | `universal` · `fdi` · `palmer` | removes the key |
  | `chart_work_view` | `existing` · `planned` · `both` | removes the key |

- **200**: the full, cleaned preferences after the merge (same shape as GET).
- **400**: the standard validation envelope with one field error per offending key — unknown key or value outside
  the list (`validation.invalid_value`, field = the key), empty or non-object body (`validation.required`, field
  `preferences`).
- **401**: no or expired token.
- **Audit**: one entry when something changed — `action update`, `entity_type user`, `entity_id` = caller,
  `changes = { "preferences.tooth_label_mode": { "before": "universal", "after": "fdi" } }`. No entry for a no-op.

## Changed: `POST /auth/login` — `data.user.preferences`

The user object gains `preferences` (cleaned, as above). Nothing else changes. Admin user views
(`GET /users`, `GET /users/:id`, `PUT /users/:id` responses) do **not** include it.

## Changed: appointment payloads — `patient` alert fields

Every endpoint that returns appointments with their patient (`GET /appointments`, `/appointments/calendar`,
`/appointments/:id`, and the transition/update responses) adds three fields to `patient`:

```json
"patient": { "id": "…", "patient_number": "P-00001", "first_name": "Sara", "last_name": "Patient",
             "first_name_ar": null, "last_name_ar": null, "phone": "+966500001111", "no_show_count": 0,
             "no_show_flag": false,
             "allergies": ["Penicillin"], "chronic_conditions": [], "current_medications": [] }
```

Additive; existing clients ignore them. The guards are unchanged (`appointments:read` etc.); every role with
appointment read also has patient read (§20).

## Unchanged endpoints used by the shortcuts

| Shortcut | Endpoint (existing) | Guard |
|---|---|---|
| Header search | `GET /patients/search?q=` | `patients:read` |
| Returning patient | `GET /patients/:id/appointments?take=50` (only when `last_visit_date` is empty) | `patients:read` |
| Check in on a block | `POST /appointments/:id/check-in` | `appointments:update` |
| Add to waitlist | `POST /waitlist` | `appointments:create` |
| Record a planned item | `GET /patients/:id/treatment-plans?linkable=true`, `POST /encounters/:id/procedures` | `treatment_plans:read/write`, `encounters:update` |
| Tooth status on click | `PUT /teeth/:id` `{ status }` | `dental_chart:write` |
| Plan with first phase | `POST /treatment-plans` then `POST /treatment-plans/:id/phases` | `treatment_plans:write` |
| Provider schedule hours | `GET /branches/:id/working-hours` | `branches:read` |
| Document download / edit | `GET /documents/:id/download`, `PUT /documents/:id` | `documents:read` / `documents:read`+`upload` |
