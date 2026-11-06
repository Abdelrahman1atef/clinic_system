# API Contract: Pilot Readiness (026)

Base `/api/v1`, JSON envelope `{ status, message, data | error }` (constitution V). **Changed for every route**: error
envelopes gain `reference` (`{ status: "error", message, error?, reference: "7F3KQ92M" }`) and every response carries
`X-Request-Id` (MVP v1.21 §3 O3). Errors are translation keys rendered with `req.t`.

## Cross-cutting behaviour

| Behaviour | Contract |
|---|---|
| Allowed origins | `Access-Control-Allow-Origin` only for `CLIENT_URL`'s origin and `CORS_ORIGINS`; `Access-Control-Allow-Credentials: true`; other origins get no CORS headers (the browser blocks the read) *(amended 2026-11-06, DOC-02: since 034 the allow-list also admits live clinic addresses, `<slug>.<APP_BASE_DOMAIN>` and active custom domains, and a failed lookup answers false - `server/src/middleware/security.middleware.ts:25-31`, `corsPolicy` :111-117)* |
| Security headers | every response: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Strict-Transport-Security` (production), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(self), geolocation=()` (microphone: 021 voice dictation) |
| Body limit | JSON/form > `MAX_JSON_BODY` (1 MB) → **413** `errors.payload_too_large`; `/patient-imports` POST accepts 8 MB |
| Per-address limits | **429** `errors.too_many_attempts` (`{{minutes}}`), header `Retry-After: <s>`, `error: { retry_after_seconds }` — buckets in MVP §6 rule 17 |
| Revoked session | **401** `errors.session_revoked` on any JWT route after §6 rule 16 |
| Redis down on a JWT route | **503** `errors.service_unavailable` |

## Health

### `GET /health` — unchanged (public)
`200 { status: "success", data: { status: "ok", timestamp } }`

### `GET /health/ready` — new (public, not rate-limited, not audited)
- `200 { status: "success", data: { status: "ready" } }`
- `503 { status: "error", message: "Not ready", error: { status: "not_ready", failing: ["redis"] }, reference }`
  — `failing` ⊂ `database`, `redis`, `storage`; each check times out after 2 s.

## Authentication (§6 rules 14–19)

Cookie `clinic_rt` = `HttpOnly; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800; Secure` (when `COOKIE_SECURE`).
**Session payload** (`SessionPayload`) = `{ token, expires_in, user: {…as today: id, email, names, avatar_url,
default_room, organization, preferences, roles, permissions, scopes}, support: { phone, whatsapp, email } | null }`.
`refresh_token` no longer appears in any body.

| Route | Auth | Request | Success | Errors |
|---|---|---|---|---|
| `POST /auth/login` | public, `signin` limit (counts failed sign-ins only) | `{ email, password }` | 200 `SessionPayload` + `Set-Cookie: clinic_rt` | 401 `errors.invalid_credentials`, 423 lockout (unchanged), 429 |
| `POST /auth/refresh` | cookie + cross-site check, `refresh` limit | no body; headers `Origin`, `X-Requested-With: clinic-web` | 200 `SessionPayload` + rotated `Set-Cookie` — or, inside the 20 s grace, 200 `SessionPayload` **without** `Set-Cookie` | 401 `errors.invalid_refresh_token` (+ cookie cleared), 401 `errors.session_reused` (all sessions revoked, cookie cleared), 403 `errors.cross_site_request`, 429, 503 |
| `POST /auth/logout` | cookie + cross-site check (no JWT needed) | `{ all?: boolean }` | 200 `null` + cookie cleared; `all` revokes every session of the cookie's user | 403 `errors.cross_site_request`; a missing/unknown cookie still answers 200 (idempotent) |
| `POST /auth/forgot-password` | public, `forgot` limits (address and e-mail) | `{ email }` | 200 `null` (always, as today) | 429 |
| `POST /auth/reset-password` | public, `reset` limit | `{ token, newPassword }` | 200 `SessionPayload` + `Set-Cookie` (active account) or `null` (unchanged rule 10) | 400 `errors.invalid_reset_token`, 429 |
| `POST /auth/change-password` | JWT | `{ current_password, new_password }` | 200 `SessionPayload` + `Set-Cookie` (other sessions revoked) | 400 field `current_password` `errors.current_password_wrong` (counts towards lockout), 422 field `new_password` (rule 7 / same as current), 401, 423 |
| `POST /dev/quick-login` | development only (unchanged gate) | as today | `SessionPayload` + `Set-Cookie` | — |

Audit: login/logout as today; reset `update` (unchanged); change-password `update` on the user `{ password_changed:
true }` recorded by the service (route `selfAudited`); refresh not audited (unchanged).

## Users (changed behaviour, same routes)

- `PUT /users/:id` — when the body sets `password` or moves `status` away from `active`: §6 rule 16 revocation after the
  update commits.
- `DELETE /users/:id` — revocation after the soft delete.

## Client error reports — new

### `POST /client-errors` (JWT; 20 per minute per user; not audited)
Request `{ message: string ≤ 500, stack?: string ≤ 8000, route: string ≤ 200, reference?: string ≤ 16,
user_agent?: string ≤ 300 }` → `204`. Logged at `error` with the caller's ids (values passed through the redactor) and
forwarded to error tracking when configured. 422 on validation, 429 over the limit.

## Patients (changed)

- Serialised patient (profile, list, search/card results, appointment's `patient`): adds `previous_file_number`
  (profile/list/search) and `details_incomplete: boolean` (all).
- `POST /patients`, `PUT /patients/:id`: accept `previous_file_number` (optional, ≤ 50, trimmed).
- Search (`GET /patients/search`, `POST /patients/search`): `q` also matches `previous_file_number` exactly
  (case-insensitive).
- `PUT /patients/:id` on an incomplete patient never requires `date_of_birth` / `gender` (unchanged API rule: omitted
  is allowed; blanking a set value is still refused).

## Patient imports — new (Patients Import; mounted at `/api/v1/patient-imports` with its own 8 MB JSON parser)

All routes: JWT + `requirePermission('patients','import')`; foreign ids → 404 `errors.not_found`; writes recorded by
the service (`selfAudited: ['patient-imports']`). `PatientImportSummary` =
`{ id, branch: {id, name}, file_name, status, total_rows, ready_count, incomplete_count, duplicate_count,
refused_count, created_count, skipped_count, removed_count, kept_count, ignored_columns, created_by: {id, name},
applied_by, undone_by, applied_at, undone_at, expires_at, created_at, can_apply, can_discard, can_undo }`.

### `GET /patient-imports?skip&take`
`200 { items: PatientImportSummary[], total, columns: ImportColumn[] }` — `ImportColumn = { key, heading_en,
heading_ar, required: boolean, example: string, format?: "date" | "list" | "phone" | "enum", values?: string[] }`
(the template source; `required` true for `first_name`, `last_name`, `phone`).

### `POST /patient-imports` — check and preview (§7 rules 15–16)
Request `{ branch_id: uuid, file_name: string ≤ 255, header: string[] (1–60), rows: string[][] (1–10 000, each ≤ 60
cells, each cell ≤ 1 000 chars) }`.
- 201 `PatientImportSummary` (status `previewed`, `expires_at` = +24 h).
- 422 field `rows` `patient_import.too_many_rows` / `patient_import.empty`; field `header`
  `patient_import.missing_columns` with `{ columns: [...] }`; field `branch_id` 404 `errors.branch_not_found`.
- 429 `errors.too_many_attempts` after 10 previews in an hour by the same user (`import-preview` bucket, R8).

### `GET /patient-imports/:id`
`200 PatientImportSummary` (poll every 2 s while `applying`).

### `GET /patient-imports/:id/rows?group=ready|duplicate|refused&skip&take[&format=csv]`
- JSON: `200 { items: [{ n, incomplete, values: { first_name, last_name, first_name_ar, last_name_ar, phone,
  date_of_birth, gender, national_id, previous_file_number }, reasons: [{ key, text }], match: { kind,
  patient_id?, patient_number?, name?, row?, by } | null }], total }` (only while `rows` is kept: `previewed`; else 409
  `patient_import.rows_gone`).
- `format=csv` (`group=refused` only): the refused rows with the original columns plus a `reason` column in the
  caller's language, `toCsv` with the formula guard, UTF-8 BOM, `fileResponse` `text/csv`.

### `POST /patient-imports/:id/apply` — §7 rule 17
Request `{ include_rows: number[] }` (row numbers `n` of duplicate rows to create anyway; each must be a duplicate row
of this import, else 422). `202 PatientImportSummary` (status `applying`; the job runs). 409
`patient_import.invalid_status` unless `previewed` and not expired (`patient_import.expired`).

### `POST /patient-imports/:id/discard`
`200 PatientImportSummary` (status `discarded`, rows cleared). 409 unless `previewed`.

### `POST /patient-imports/:id/undo` — §7 rule 18
`200 { import: PatientImportSummary, kept: [{ patient_id, patient_number, name, reasons: ["has_appointments" |
"has_encounters" | "edited" | …] }] }`. 409 `patient_import.undo_not_allowed` unless `applied`/`failed`, not undone,
`applied_at` (or creation for `failed`) within 30 days.

## Reports (changed figures, same routes)

- `GET /reports/patients` adds `imported: { total, rows: [{ period, count }] }` (all scope only, like acquisition);
  registrations and *new* exclude imported patients; imported patients seen count as *returning*.
- `GET /reports/dashboard` `patients.new_today` excludes imported patients.
- CSV `part=imported` for the patients report.

## Not HTTP: command-line contracts

See [operations.md](./operations.md) for `bootstrap`, `demo-clinic`, `storage-copy`, `verify-restore`, the backup
scripts, `perf-data`, `perf-timing` and the CI jobs.
