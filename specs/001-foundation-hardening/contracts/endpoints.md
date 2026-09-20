# Contract: Existing Endpoints after Hardening

No routes are added or removed. This table records the **behavioural changes** callers will observe.
Field-level validation rules are in `data-model.md` §4; envelope shapes in `api-envelope.md`.

| Method & path | Auth | Change in this feature |
|---|---|---|
| `GET /health` | none | Body now uses the envelope: `{ status: "success", data: { status: "ok", timestamp } }` |
| `POST /api/v1/auth/login` | none | Validation errors → 400 envelope with `error[]` (was raw `{ errors: [...] }`); wrong credentials → 401 `errors.invalid_credentials`; inactive → 403 `errors.account_inactive` (were 500 with English text) |
| `POST /api/v1/auth/refresh` · `/logout` · `/forgot-password` · `/reset-password` | none | Unchanged stubs (feature 004); `/reset-password` validation now via envelope |
| `POST /api/v1/organizations` | **required** | **403 `errors.forbidden` for every caller** until feature 002 (was unauthenticated create) |
| `GET /api/v1/organizations/:id` | required | Invalid UUID → 400 validation envelope; not found → 404 |
| `PUT /api/v1/organizations/:id` | required | Body validated (allow-list); `status` must be a valid `OrganizationStatus` |
| `POST /api/v1/branches` · `PUT /branches/:id` | required | Body validated; `status` must be a valid `BranchStatus`; `code` uniqueness per organisation → 409 |
| `GET /api/v1/branches` · `/:id` · `DELETE /:id` | required | UUID validation; soft delete unchanged |
| `POST /api/v1/users` · `PUT /users/:id` | required | Body validated; password complexity enforced (min 8, upper+lower+digit); duplicate email → 409; `password_hash` never returned |
| `GET /api/v1/users` · `/:id` · `DELETE /:id` | required | UUID validation; soft delete unchanged |
| `POST /api/v1/roles` · `PUT /roles/:id` | required | Body validated; `slug` pattern enforced |
| `DELETE /api/v1/roles/:id` | required | System roles (`is_system = true`) → 409 `errors.conflict` (spec §6 rule 2) |
| `POST /api/v1/patients` · `PUT /patients/:id` | required | `gender`, `blood_type`, `referral_source` must be valid enum literals; phone format enforced; `date_of_birth` not in future |
| `GET /api/v1/patients` · `/search` · `/:id` · `DELETE /:id` | required | Query/UUID validation; `take` capped at 100 |
| any unknown path | — | 404 `errors.route_not_found` envelope (was Express default HTML) |

**Guarantees preserved**: response `data` shapes for every success case are unchanged (same fields,
same casing) so existing client pages keep working after the shared client is introduced.

**Authentication failure semantics** (all 401): missing header, non-Bearer scheme, malformed token,
bad signature, expired token. Message key `errors.unauthorized`.
