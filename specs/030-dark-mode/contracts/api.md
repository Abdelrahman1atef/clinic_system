# API contract changes (030)

All responses use the standard envelope (`utils/response.ts`). Errors are translated (`req.t`).

## Clinic realm — interface preference `theme`

`PATCH /api/v1/users/me/preferences` (existing, signed-in user, own account only)

```json
{ "theme": "dark" }
```

- `theme` ∈ `light` | `dark` | `system`; any other value → **422** `validation_failed` (field `theme`), like every
  other preference key.
- **200** → the full cleaned preferences object (existing behaviour), e.g. `{ "theme": "dark", "time_format": "24h" }`.
- Audited by the user service as an `update` of the user's preferences (existing).
- During a support session → **403** `support_session_forbidden` (existing deny list `/users/*` writes).

`GET /api/v1/users/me/preferences`, the login payload, `POST /auth/refresh` and `GET /auth/status` carry `theme` inside
`preferences` when set (existing mechanism; a missing key means `system`).

## Platform realm — operator theme

`PUT /api/v1/platform/auth/me/theme` — chain: allowed address → platform token → platform matrix (signed in, any role;
no step-up) → validator → controller → platform audit (existing middleware).

Request:

```json
{ "theme": "system" }
```

| Status | When | Body |
|---|---|---|
| 200 | saved | `{ "theme": "system" }` |
| 401 | no / expired platform token | standard |
| 422 | `theme` missing or not one of `light`, `dark`, `system` | `validation_failed`, field `theme` |

The administrator's own row only (`req.platformAdmin.id`); no id in the path. Platform audit action
`platform_auth.theme` (target the administrator, no other data).

`admin` objects returned by `POST /platform/auth/factor/confirm`, `/factor/verify`, `/passkeys/verify` (sign-in),
`POST /platform/auth/refresh` and `GET /platform/auth/me` gain:

```json
{ "admin": { "id": "…", "name": "…", "email": "…", "role": "platform_owner", "status": "active", "theme": "dark" } }
```

`tests/platform/routes.fixture.ts` lists `{ method: 'put', path: '/auth/me/theme', key: null }` (signed-in route like
`GET /auth/me`).
