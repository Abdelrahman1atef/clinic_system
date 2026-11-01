# Contracts — 056 Treatment sessions (HTTP, `/api/v1`)

All answers use the standard envelope; every string via `req.t()`.

| Method & path | Permission | Body → answer |
|---|---|---|
| `PUT /treatment-plans/:id/sessions` | Treatment Plans Write (scope) | `{ expected_session_count: 1–50 \| null, reason?: string(3–300) }` → the plan read. 400 `treatment_plan.session_reason_required` when raising on an Accepted / In-progress plan without a reason; 409 for a Completed / Cancelled plan. Audited (before / after / reason). |
| `GET /treatment-plans/:id` | Treatment Plans Read | adds `expected_session_count`, `session_count_reason`, `session_count_changed_at`, `sessions: [{ number: number \| null, state, appointment: { id, date, start_time } \| null, encounter: { id, encounter_number, status } \| null, provider, procedures: [{ id, name, tooth_number, status }] }]` |
| `POST /appointments` · `PUT /appointments/:id` (not arrived) | Appointments Create / Update | accepts `treatment_plan_id` (uuid \| null on update). 400 `errors.plan_not_open_for_sessions` / 404 for another patient's plan. |
| `POST /appointments/walk-in` · `POST /encounters` (no appointment) | as today | accept optional `treatment_plan_id` |
| `PUT /encounters/:id/treatment-plan` | Encounters Update (scope) | `{ treatment_plan_id: uuid \| null }` on an In-progress visit → the visit read. 409 `encounter.plan_has_procedures` when unlinking a plan that has procedures on the visit. |
| appointment read · Today card · encounter read | existing | add `plan_session: { plan_id, plan_number, number, of } \| null` |
| Today stats | existing | adds `treatment_sessions` |

`visit_category` may now answer `treatment_session` on cards, the appointment / encounter reads and `GET /appointments/visit-category`
(the booking dialog of a session shows no consultation fee).
