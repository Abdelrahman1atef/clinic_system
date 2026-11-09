# Contract: Standard API Envelope

**Scope**: every HTTP response from `server/` (all `/api/v1/*` routes, `/health`, unknown routes).
**Producer**: `server/src/utils/response.ts` only. **Consumer**: `client/src/api/client.ts` response
interceptor (and any future mobile client).

## Request headers honoured

| Header | Effect |
|---|---|
| `Accept-Language: ar` / `en` | Every `message` and every `error[].message` is rendered in that language (`i18next-http-middleware`). Unsupported → `en`. |
| `Authorization: Bearer <jwt>` | Required on every route except the five public ones (below). |

## Shapes

### Success — `200 OK`
```json
{ "status": "success", "message": "Logged in successfully", "data": { … } }
```
`message` is optional (present when the controller passes a key). `data` may be an object, array or `null`.

### Created — `201 Created`
Same shape as success, status code 201.

### Error — `4xx` / `5xx`
```json
{ "status": "error", "message": "<localised>", "error": <optional details> }
```

| HTTP | `message` key | `error` payload |
|---|---|---|
| 400 | `errors.validation_error` | `[{ "field": "phone", "message": "Phone is required" }, …]` — one entry per failing field, all fields reported |
| 400 | `errors.invalid_json` | omitted |
| 400 | `errors.invalid_reference` | omitted (foreign key violation) |
| 401 | `errors.unauthorized` | omitted (missing, malformed, invalid or expired token) |
| 403 | `errors.forbidden` | omitted |
| 404 | `errors.not_found` / entity-specific (`errors.patient_not_found` …) | omitted |
| 404 | `errors.route_not_found` | omitted (unknown URL) |
| 409 | `errors.conflict` | omitted (unique violation, deleting a system role) |
| 500 | `errors.internal_server_error` | stack string **only when** `NODE_ENV=development`; otherwise omitted |

**Invariants**

1. No response body ever bypasses the envelope — including bodies produced by middleware
   (authentication, validation, error handler) and by the 404 fallback.
2. `status` is exactly `"success"` or `"error"`.
3. Field names in `error[].field` are the request body / query field names (snake_case).
4. Messages are never English when `Accept-Language: ar` is sent and never Arabic when `en` is sent.
5. Health: `GET /health` → `200 { status: "success", data: { status: "ok", timestamp } }`.

## Public routes (no `Authorization` required)

`POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/forgot-password`,
`POST /api/v1/auth/reset-password`, `GET /health`. Everything else → 401 envelope when the header is
missing or invalid.

> **Amended 2026-11-06 (DOC-02):** This five-route list is the state as of 001. The current allow-list is the `PUBLIC` array in `server/tests/architecture/auth-matrix.test.ts:14-47` (more than twenty entries: also `/health/ready`, `/auth/logout`, `/auth/factor/*`, `/auth/support-session`, `/auth/handoff/redeem`, `/auth/choose`, `/webhooks/whatsapp*`, `/webhooks/payments*`, `/tenant-exports/download`, `/internal/tls-ask`), plus the separate `/api/public/*` (`server/src/public.router.ts`, mounted `app.ts:120`) and `/api/v1/platform` realm (`app.ts:168`). See MVP spec §6.

## Client-side handling (`client/src/api/client.ts`)

- Success/created: the interceptor resolves with `response.data = envelope.data` (existing behaviour,
  preserved so pages keep reading `.data`).
- Error: the interceptor rejects with `ApiError { status, message, fieldErrors }` where
  `fieldErrors[field] = message` for each validation entry (empty object otherwise).
