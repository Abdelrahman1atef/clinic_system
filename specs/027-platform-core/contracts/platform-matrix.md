# Contract: Platform Permission Matrix (027)

`server/src/config/platform-permissions.ts` — `PLATFORM_PERMISSION_MATRIX`, replayed by
`tests/platform/matrix.test.ts` against every route of `contracts/platform-api.md` (the same approach as
`tests/rbac/matrix.test.ts`). Roles are fixed. MVP v1.22 §25.

| Key | platform_owner | platform_support | platform_finance | platform_viewer |
|---|---|---|---|---|
| `overview:read` | ✅ | ✅ | ✅ | ✅ |
| `tenants:read` (list, detail, staff metadata, branches, usage, channels status, history) | ✅ | ✅ | ✅ | ✅ |
| `tenants:export` (CSV) | ✅ | ✅ | ✅ | ❌ |
| `tenants:create` | ✅ | ✅ | ❌ | ❌ |
| `tenants:update` (profile, type, country) | ✅ | ✅ | ❌ | ❌ |
| `tenants:plan` (plan label) | ✅ | ❌ | ✅ | ❌ |
| `tenants:suspend` (suspend; reactivate from suspended) | ✅ | ✅ | ✅ | ❌ |
| `tenants:cancel` (cancel; reactivate from cancelled) | ✅ | ❌ | ❌ | ❌ |
| `channels:write` (credentials, disable, platform default) | ✅ | ❌ | ❌ | ❌ |
| `channels:verify` | ✅ | ✅ | ❌ | ❌ |
| `support:act` (reset link, unlock, revoke sessions) | ✅ | ✅ | ❌ | ❌ |
| `health:read` | ✅ | ✅ | ✅ | ✅ |
| `queues:retry` | ✅ | ✅ | ❌ | ❌ |
| `audit:read` | ✅ (all) | ✅ (tenant entries + own) | ❌ | ❌ |
| `audit:export` | ✅ | ❌ | ❌ | ❌ |
| `admins:manage` | ✅ | ❌ | ❌ | ❌ |
| own account (`/auth/*`) | ✅ | ✅ | ✅ | ✅ |

Refusal: 403 `errors.platform_forbidden`. The console hides actions the role lacks (UI only — the API decides).
