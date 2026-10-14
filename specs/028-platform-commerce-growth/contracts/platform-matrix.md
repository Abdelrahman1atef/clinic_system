# Platform permission matrix — 028 additions

Keys added to `server/src/config/platform-permissions.ts` (027's 16 keys unchanged; `tenants:plan` now guards
`PUT /tenants/:id/plan`). Replayed by `tests/platform/matrix.test.ts` over `tests/platform/routes.fixture.ts`.

| Key | owner | support | finance | viewer |
|---|---|---|---|---|
| plans:read | ✅ | ✅ | ✅ | ✅ |
| plans:write | ✅ | ❌ | ❌ | ❌ |
| tenants:limits | ✅ | ❌ | ✅ | ❌ |
| tenants:activate | ✅ | ❌ | ✅ | ❌ |
| tenants:trial | ✅ | ✅ | ✅ | ❌ |
| features:write | ✅ | ❌ | ❌ | ❌ |
| tenants:specialties | ✅ | ✅ | ❌ | ❌ |
| registry:read | ✅ | ✅ | ✅ | ✅ |
| registry:write | ✅ | ❌ | ❌ | ❌ |
| leads:read | ✅ | ✅ | ✅ | ✅ |
| leads:write | ✅ | ✅ | ❌ | ❌ |
| leads:erase | ✅ | ❌ | ❌ | ❌ |
| leads:export | ✅ | ❌ | ❌ | ❌ |
| demand:read | ✅ | ✅ | ✅ | ✅ |
| announcements:write | ✅ | ✅ | ❌ | ❌ |
| support:read_only | ✅ | ✅ | ❌ | ❌ |
| support:full | ✅ | ❌ | ❌ | ❌ |
| staff:factor_reset | ✅ | ✅ | ❌ | ❌ |
| settings:write | ✅ | ❌ | ❌ | ❌ |

Own passkeys (`/auth/passkeys*`) need only a platform session (like 027's own-account routes).

## Clinic matrix (§20) additions

| Resource × action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| support_access: read | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| support_access: manage | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| plan: read | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

Module of both: `core.admin` (essential). Existing organisations' system roles receive them once on upgrade.
