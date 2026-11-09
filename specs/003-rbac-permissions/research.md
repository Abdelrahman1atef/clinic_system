# Research — 003 rbac-permissions

## R1 — Where grants are evaluated

**Decision**: resolve the caller's effective grants from the database on every protected request
(`user_roles ⋈ role_permissions ⋈ permissions`, filtered on `users.status = 'active'`), not from the
JWT. The JWT still carries `roles` (slugs) as §6 requires; they are informational for the client.

**Rationale**: FR-006/SC-002/SC-003 — role or grant changes and deactivation must apply on the next
request. A single indexed query (< 5 ms) is cheaper than any invalidation protocol at this scale.

**Alternatives**: permissions inside the JWT (stale until expiry; token bloat), Redis cache with
invalidation (correct but premature — the constitution's Phase 6 "Redis caching" item owns it).

## R2 — Deactivated users

**Decision**: when the grant lookup finds no active user, `requirePermission` answers **401**
`errors.account_inactive` (the token is no longer usable). Routes with no permission gate do not exist
after this feature (every route has one), so the check is universal.

## R3 — Qualifiers (a)/(b)/(c) of §20

**Decision**: one `scope` column on `role_permissions` with enum `PermissionScope { all, own, summary,
financial }`, default `all`. `GET /permissions` lists the allowed qualifiers per pair; the middleware
exposes the *most permissive* held scope (`all` > others) on `req.permission`.

**Rationale**: the spec's join table has no column for the qualifier but the matrix needs it; a scoped
grant is still "one grant" so the table stays a join table. Interpretation of `own/summary/financial`
belongs to the modules that own those resources (007+), so no filtering logic is written here.

**Alternatives**: separate `*_own` actions (explodes the catalogue and hides the relationship);
a JSON `conditions` column (over-general for three fixed qualifiers).

## R4 — Catalogue source of truth

**Decision**: `server/src/config/permissions.ts` holds `PERMISSION_CATALOGUE` (resource, action,
qualifiers) and `DEFAULT_ROLE_GRANTS` (the §20 table, one entry per ✅ cell, with qualifier). The server
upserts the catalogue into `permissions` at boot and in `npm run seed`; validators and the matrix test
read the same constants.

**Rationale**: a later feature adding a resource edits one file; the DB follows automatically; the test
can assert the constants against a literal transcription of §20 so the spec, code and DB cannot drift
from one another.

## R5 — Resource names

**Decision**: `organization, branches, users, roles, patients, appointments, encounters,
dental_chart, treatment_plans, services, invoices, payments, documents, messages, segmentation,
reports, audit_logs`; actions as printed in §20 lower-cased (`read, write, create, update, delete,
refund, upload, send`). Existing `requirePermission('patients', 'read')` call sites remain valid.

## R6 — Migration strategy (snake_case rename + new tables)

**Decision**: one hand-written migration:
1. `ALTER TABLE "X" RENAME TO "xs"` for the ten tables, then rename primary-key, unique, index and
   foreign-key constraints to Prisma's default names (`<table>_pkey`, `<table>_<cols>_key`,
   `<table>_<cols>_idx`, `<table>_<col>_fkey`) so `prisma migrate diff` reports no drift.
2. `CREATE TYPE "PermissionScope"`, create `permissions`, `role_permissions`, `user_roles`; add
   `roles.updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` and unique
   `(organization_id, slug)`.
3. Rename legacy `super_admin` roles to `owner` (`UPDATE roles SET slug='owner', name='Owner'`).

Default roles and grants are **not** inserted by SQL (45 pairs × 6 roles is brittle) (amended 2026-11-06, DOC-02: "45" was already inconsistent with the 39 pairs of data-model.md; the catalogue today is `PERMISSION_MATRIX` in `server/src/config/permissions.ts`, not a fixed count); the seed and the
boot-time provisioning (`provisionDefaults` for every organisation lacking the six slugs) do it
idempotently. Data checks: `SELECT count(*)` per table before/after; `prisma migrate diff
--from-migrations --to-schema-datamodel --shadow-database-url` must print "No difference detected".

**Alternatives**: letting Prisma generate the migration (drops and recreates tables — data loss);
keeping PascalCase (extends the drift the constitution says not to extend).

## R7 — Owner safety rails

**Decision**: the `owner` role's grants are immutable (always the full catalogue; `PUT
/roles/:id/permissions` → 409 `errors.owner_role_locked`); an organisation must keep ≥ 1 active user
with `owner` (`PUT /users/:id/roles`, `DELETE /users/:id` → 409 `errors.last_owner`); only a caller
holding `owner` may grant or revoke `owner` (403).

## R8 — Client permission model

**Decision**: login returns `user.roles` (slugs) and `user.permissions` (`resource:action`); stored with
the user in localStorage; `usePermissions()` exposes `can(resource, action)` and `roles`. Navigation
items declare a `permission` and the Sidebar filters; `<RequirePermission>` wraps admin routes and
redirects to `/dashboard`. Existing 002 page tests continue to run with a mock owner user that holds
every permission.

## R9 — Roles page UI

**Decision**: `/admin/roles` — a `TableCard` per selected role: rows = resources, columns = actions
(the union used by that resource; unused cells rendered as "—"), each cell a `Toggle`; a `Select` for
the qualifier appears next to ticked cells whose pair allows one. A role picker (`Select`) at the top,
a *New role* `Modal` (name, slug, description). Owner role renders read-only with an info `Alert`.
Save = one `PUT /roles/:id/permissions` with the full grant list; success toast.

## R10 — Test seeding

**Decision**: `tests/setup/auth.ts` `seedOrgBranchAdmin()` now provisions the six system roles through
the same service the seed uses and assigns `owner` to the admin; a new helper `createUserWithRole(slug)`
returns a logged-in token for any role, powering the data-driven matrix test.
