# Endpoint contracts (015)

All responses use the standard envelope (`utils/response.ts`); errors are translation keys resolved with `req.t()`.
Every route requires a JWT except `POST /auth/reset-password`. "Audit" names who records the entry: **MW** = the audit
middleware, **SVC** = the service (`auditService.record`), because the path has more than `/resource/:id/sub`.

## New routes

### `POST /api/v1/branches/:branchId/working-hours/copy` — `branches:write`

Body: `{ from_day: 0–6, to_days: (0–6)[] (1–6 unique, ≠ from_day) }`
→ `200 { data: WorkingHours[] }` (the branch's full list after the copy), message `messages.working_hours_copied`.
Errors: 404 `errors.branch_not_found`; 422 `validation.*`; 422 `errors.hours_copy_empty_source` (field `from_day`).
Audit: SVC — `delete` per removed row, `create` per created row (`entity_type: working_hours`, description
`copy:{from_day}`). Clears availability caches (R3).

### `POST /api/v1/branches/:branchId/holidays/range` — `branches:write`

Body: `{ name (≤100), date, end_date (≥ date, ≤ date + 30 days), is_recurring?, notes? (≤1000) }`
→ `201 { data: Holiday[] }`, message `messages.holidays_created` (`{ count }`).
Errors: 422 `errors.holiday_range_invalid` (field `end_date`); 409 `errors.holiday_range_clash` with
`details: { dates: string[] }`. Audit: SVC `create` per holiday (description `range`). Clears availability caches.

### `POST /api/v1/branches/:branchId/holidays/copy` — `branches:write`

Body: `{ source_branch_id: uuid }` → `201 { data: { created: Holiday[], skipped: string[] } }`, message
`messages.holidays_copied` (`{ created, skipped }`).
Errors: 404 `errors.branch_not_found` (either branch outside the organisation); 422 `errors.holiday_copy_same_branch`.
Audit: SVC `create` per holiday (description `copy:{source_branch_id}`). Clears availability caches.

### `GET /api/v1/appointments/next-available` — `appointments:read`

Query: `provider_id` (required), `from?` (YYYY-MM-DD, default today; earlier than today → today), `duration?`
(5–480), `service_id?`, `branch_id?`
→ `200 { data: { date, start_time, end_time, duration } | null }`.
Errors: 404 `errors.provider_not_found` / `errors.branch_not_found`. Not audited.

### `POST /api/v1/dental-charts/:id/teeth/status/bulk` — `dental_chart:write`

Body: `{ tooth_ids: uuid[1..52], status: ToothStatus }`
→ `200 { data: { updated: Tooth[], unchanged: number } }`, message `messages.teeth_status_updated`.
Errors: 404 `errors.dental_chart_not_found` / `errors.tooth_not_found`; 409 `errors.patient_inactive` (inactive
patient, as `PUT /teeth/:id`). Audit: SVC `update` per changed tooth (`entity_type: tooth_record`, changes
`{ status }`, description `bulk:{chartId}`).

### `GET /api/v1/patients/:id/documents/tooth-counts` — `documents:read`

→ `200 { data: { counts: { [toothNumber: string]: number } } }`. Errors: 404 `errors.patient_not_found`. Not audited.

## Extended routes

| Route | Change |
|---|---|
| `PUT /api/v1/working-hours/:id` (`branches:write`) | Optional `apply_to_matching: boolean`. When true, every other branch row identical to the **original** (start, end, break start, break end) receives the same changes; all-or-nothing; 422 `errors.hours_overlap` names the first failing day (`details: { day_of_week }`). Response unchanged (the primary row). Audit: MW `update` (primary) + SVC `update` per other row. |
| `POST/PUT/DELETE` hours and `POST/DELETE` holidays | Clear availability caches after the write (R3). |
| `POST /api/v1/auth/reset-password` (public) | `200 { data: LoginResult | null }` — `LoginResult` = the `POST /auth/login` payload for an active account; `null` for inactive. Audit: SVC `update` user (`password_reset`) + `login`. (Amended 2026-11-06, DOC-02: superseded by 026 / 028 / 035 - the answer is `LoginResult` without `refresh_token` (the HttpOnly `clinic_rt` cookie is set instead), or an MFA / clinic-chooser challenge, or `null` for an inactive account: `server/src/modules/auth/auth.controller.ts:146-152`.) |
| `POST /api/v1/roles` (`roles:write`) | Optional `copy_from_role_id: uuid` (same organisation, else 404 `errors.role_not_found`). Response: the role incl. copied permissions. Audit: MW `create` (snapshot incl. permissions). |
| `GET /api/v1/appointments/calendar` (`appointments:read`) | Adds `availability: [{ date, holiday: string|null, open: Interval[], providers: { [providerId]: Interval[] } }]`; day view adds empty groups (every available active provider of the branch or, by room, every active room; scope own → only the caller). `Interval = { start_time, end_time }`. |
| `POST /api/v1/appointments` (`appointments:create`) | Optional `waitlist_id: uuid`: caller must also hold `appointments:update` (else 403 `errors.forbidden`); entry same branch + patient and waiting/contacted (else 409 `errors.waitlist_not_bookable`); entry → booked + `appointment_id` in the booking transaction. `rescheduled_from` in the body is ignored. Audit: MW `create` appointment + SVC `update` waitlist entry. |
| `POST /api/v1/appointments/:id/reschedule` (`appointments:update`) | Old appointment excluded from conflicts; create + cancel in one transaction; scope own + `provider_id` ≠ caller → 403 `errors.forbidden`; old status re-checked in the transaction (409 `errors.invalid_transition`). |
| `GET /api/v1/waitlist` | Each entry adds `appointment: { id, appointment_number, date, start_time } | null`. |
| `POST /api/v1/treatment-plans/:id/accept` (`treatment_plans:write`) | Optional `acknowledgment_document_id: uuid` — only with `acknowledgment_method: signed`; document visible to the caller, same patient, `consent_form`, not archived (else 422 `errors.acknowledgment_document_invalid`). Plan DTO adds `acknowledgment_document_id`. |

## Unchanged but newly used

- `POST /documents/upload` (consent form from the Accept dialog), `POST /documents/:id/restore` (*Undo*),
  `DELETE /documents/:id` (row *Archive*), `POST /patients` (inline registration), `GET /patients/duplicates`,
  `POST /treatment-phases/:id/procedures/bulk` and `POST /treatment-plans` (single-tooth planning).
