# Tasks: Role-Based Access Control

**Input**: Design documents from `/specs/003-rbac-permissions/` (plan, research R1–R10, data-model, contracts/endpoints.md, quickstart)

**Tests**: included — the constitution (IX) requires acceptance criteria to be automated.

## Phase 1: Setup

- [X] T001 Add `Permission`, `RolePermission`, `UserRole`, enum `PermissionScope`, `Role.updated_at` + `@@unique([organization_id, slug])`, and `@@map` snake_case plural names on all ten models in `server/prisma/schema.prisma`
- [X] T002 Hand-write `server/prisma/migrations/20260921120000_rbac_permissions/migration.sql` (R6: renames + constraint renames, new type/tables, roles.updated_at, super_admin→owner) and verify `migrate diff` = no difference against a shadow DB
- [X] T003 Create `server/src/config/permissions.ts` — `PERMISSION_CATALOGUE`, `QUALIFIERS`, `DEFAULT_ROLE_GRANTS`, `SYSTEM_ROLES` (data-model §3–§4)
- [X] T004 [P] Add server locale keys (data-model §6) to `server/src/config/locales/{en,ar}/translation.json`
- [X] T005 [P] Add client locale keys (data-model §6) to `client/public/locales/{en,ar}/translation.json`

## Phase 2: Foundational

- [X] T006 Create `server/src/modules/permission/permission.repository.ts` — `upsertCatalogue`, `findAll`, `findEffectiveGrants(userId)` (active user ⋈ user_roles ⋈ role_permissions ⋈ permissions)
- [X] T007 Create `permission.service.ts` — `syncCatalogue`, `listCatalogue` (grouped + qualifiers), `effectiveGrants(userId)`, `provisionDefaultRoles(orgId)` (idempotent, uses DEFAULT_ROLE_GRANTS)
- [X] T008 Create `permission.{controller,routes,validator,constants}.ts`; mount `/api/v1/permissions` in `server/src/app.ts` behind `authenticate` + `requirePermission('roles','read')`
- [X] T009 Rewrite `requirePermission` in `server/src/middleware/role.middleware.ts` per R1/R2 (401 inactive, 403 no grant, `req.permission = { resource, action, scope }`)
- [X] T010 Call `permissionService.syncCatalogue()` + `provisionDefaultRoles` for every organisation lacking system roles at boot in `server/src/server.ts`
- [X] T011 Update `server/tests/setup/auth.ts` — provision system roles via the service, assign `owner`, add `createUserWithRole(app, slug)` helper; update raw table names in `tests/modules/enums.test.ts`

## Phase 3: US1 — Matrix enforcement (P1)

- [X] T012 [US1] Guard organisation routes (`organization:read/write`), re-open `POST /organizations` and provision roles in `organization.service.ts` (amended 2026-11-06, DOC-02: the route was removed by 027; provisioning is `provisionTenant` in `platform-tenant.service.ts:465`)
- [X] T013 [P] [US1] Guard branch routes (`branches:read/write`) in `branch.routes.ts`
- [X] T014 [P] [US1] Guard user routes (`users:read/write`) and role routes (`roles:read/write`)
- [X] T015 [US1] Add roles to JWT payload and `roles`+`permissions` to login result in `auth.service.ts`; extend `AuthUser` type
- [X] T016 [US1] Write `server/tests/rbac/matrix.test.ts` — data-driven: for each system role × each guarded route, expect 2xx/4xx-non-403 where §20 ✅ and 403 where ❌; assert `DEFAULT_ROLE_GRANTS` equals a literal transcription of §20
- [X] T017 [US1] Write `server/tests/rbac/middleware.test.ts` — inactive user → 401, additive roles, most-permissive scope, unknown user → 401
- [X] T018 [US1] Update `tests/architecture/auth-matrix.test.ts` CONTRACT list with the new routes; add `tests/architecture/naming.test.ts` (all tables snake_case plural; migration renames all ten)

## Phase 4: US2 — Role assignment (P1)

- [X] T019 [US2] `user.repository.ts`: include roles in selects, `setRoles`, `countActiveOwners`, org-scoped finders
- [X] T020 [US2] `user.service.ts`: `role_ids` required on create, `assignRoles`, owner rails (R7), org scoping; `user.validator.ts`: `role_ids` rules; `user.routes.ts`: `PUT /:id/roles`
- [X] T021 [US2] Tests `server/tests/modules/user.test.ts` (update) + `server/tests/rbac/user-roles.test.ts` (min one role, cross-org, last owner, owner grant restricted, effect on next request)
- [X] T022 [US2] Client `client/src/api/{users,roles,permissions,auth}.ts` — types with `roles`/`permissions`, `setRoles`, `listRoles`, `listPermissions`, `setRolePermissions`
- [X] T023 [US2] Client `AdminUsers.tsx` — role multi-select (checkbox list of Toggles) in Add user modal, roles badges column, *Edit roles* action + modal; tests in `client/src/test/pages/AdminUsers.test.tsx`

## Phase 5: US3 — Roles page (P2)

- [X] T024 [US3] `role.repository.ts`: include grants + user_count, `replacePermissions`, org-scoped finders; `role.service.ts`: `getRoleWithGrants`, `setPermissions` (validate pairs/qualifiers, owner locked), delete guards (`role_in_use`); `role.validator.ts`; `role.routes.ts` (`GET /:id`, `PUT /:id/permissions`)
- [X] T025 [US3] Tests `server/tests/rbac/role-permissions.test.ts` + update `tests/modules/role.test.ts`
- [X] T026 [US3] Client page `client/src/pages/AdminRoles.tsx` (R9) + route `/admin/roles` + nav item; tests `client/src/test/pages/AdminRoles.test.tsx`

## Phase 6: US4 — Permission-aware UI (P3)

- [X] T027 [US4] `client/src/hooks/usePermissions.ts` (`can`, `roles`, `roleLabel`), `client/src/components/RequirePermission.tsx`; wire admin routes in `App.tsx`
- [X] T028 [US4] `navigation.ts` items gain `permission`; `Sidebar.tsx` filters sections and shows role name; `PatientsList.tsx` hides *Add patient* without `patients:create`
- [X] T029 [US4] Tests: `client/src/test/hooks/usePermissions.test.tsx`, `client/src/test/layout/AppShell.test.tsx` (doctor sees no Administration), `PatientsList` add-button gating; update `test/mocks/api.ts` owner user with full permissions

## Phase 7: Polish

- [X] T030 Update `server/scripts/seed.ts` (catalogue sync, six roles, admin→owner) and `.env.example` note
- [X] T031 Run both test suites, lint, `tsc -b`; apply the migration to the dev DB and record row counts + diff result in `docs/status-report.md`
- [X] T032 Update `phases.md`, `specs/README.md` (003 ✅), constitution *Known drift* (remove RBAC stub + PascalCase items), `CLAUDE.md` structure (permission module, AdminRoles), `docs/status-report.md`

## Dependencies

Setup → Foundational → US1 → US2 → US3 → US4 → Polish. T013/T014 parallel after T009. T022 can start after T015.
