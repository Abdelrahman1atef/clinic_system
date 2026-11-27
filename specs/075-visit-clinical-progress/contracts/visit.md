# Visit contract

- Finding writes support multiple teeth and reject a second tooth-based entry for the same finding in the same visit.
- `PUT /api/v1/procedures/:id` accepts `execution_progress` with optional `expected_updated_at` as a status-only update. Accepted values are `completed`, `partial` and `not_started`. Encounters Update and assignment as the visit doctor are required. A cancelled visit, cancelled service or stale version returns 409.
- Visit billing continues to expose payment state, invoice number and collector records under the current permissions.
