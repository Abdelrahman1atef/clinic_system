# Implementation Plan: Role-Based Access Control

**Branch**: `003-rbac-permissions` | **Date**: 2026-09-21 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-rbac-permissions/spec.md` (4 stories, 14 FRs, 6 SCs)

## Summary

Add the §6 permission model (permissions catalogue, role grants with scope qualifier, user roles),
seed the six §6 system roles with the §20 matrix per organisation, resolve grants from the database
on every request in a real `requirePermission`, guard every existing route per §20, expose the
permissions/roles/user-roles endpoints, carry roles in the JWT and roles+permissions in the login
payload, and give administrators a role-assignment control on *Users* plus a *Roles* page with an
editable matrix. The migration also renames the ten existing tables to snake_case plural in place
(App. A), retiring that constitution drift. Decisions in [research.md](./research.md) R1–R10.

## Technical Context

**Language/Version**: TypeScript 5.9 (server, commonjs) / TypeScript 6 (client)

**Primary Dependencies**: Express 5, Prisma 5 (PostgreSQL 15), express-validator, jsonwebtoken, i18next; React 19, React Router 7, react-i18next, existing UI kit. **No new runtime dependencies.**

**Storage**: PostgreSQL — 3 new tables (`permissions`, `role_permissions`, `user_roles`), 1 new enum (`PermissionScope`), `roles` gains `updated_at` + unique(organization_id, slug); 10 tables renamed in place.

**Testing**: Jest + Supertest (server), Vitest + RTL (client). New: data-driven §20 matrix test, role/user-role/permission endpoint tests, table-naming architecture test, client Roles page + role assignment + `can()` tests.

**Target Platform**: Node 20+ server; evergreen desktop browsers

**Project Type**: Web application (server + client)

**Performance Goals**: one extra indexed query per protected request (< 5 ms locally); catalogue sync at boot < 200 ms

**Constraints**: constitution VI (layers, `prisma migrate`, hand-written data-preserving SQL), VII (every route guarded), III (en/ar), IV (kit only); existing 001/002 tests keep passing (updated only where table names or the new `role_ids` requirement force it)

**Scale/Scope**: 17 resources × ~2.6 actions ≈ 45 catalogue pairs; 6 system roles; 5 new endpoints; 1 new page, 1 modal, 1 hook; ~40 new locale keys per language

## Constitution Check

| # | Gate | Pre | Post | Evidence |
|---|---|---|---|---|
| I | Spec §§ cited; matches the MVP spec | ✅ | ✅ | §6 entities/rules/endpoints, §20 matrix, App. A naming; scope qualifier is the only extension (R3) |
| II | `phases.md` items identified | ✅ | ✅ | Permission middleware (RBAC); Users & Roles ⚠; Admin users ⚠; Org CRUD ⚠; Phase 0 schema ⚠ |
| III | Strings in `en` **and** `ar` | ✅ | ✅ | data-model §6; parity tests on both sides |
| IV | Kit-only UI | ✅ | ✅ | Roles page and role picker use Table/Toggle/Select/Modal/Badge; a `CheckboxGroup`-free design (Toggle per cell) |
| V | API envelope | ✅ | ✅ | all new responses via `utils/response.ts`; 403/401 via `errorResponse` |
| VI | Layered backend; migrations | ✅ | ✅ | new `permission` module with the five layers; role/user modules extended; one hand-written migration (R6) |
| VII | Security | ✅ | ✅ | this feature *is* the RBAC gate; deactivated users refused per request (R2) |
| VIII | Data model | ✅ | ✅ | UUID PKs, org scoping, timestamps on new tables, §19-style indexes |
| IX | Tests for acceptance criteria | ✅ | ✅ | SC-001/002/003/004/005 automated; SC-006 client tests + quickstart |
| — | New runtime deps | ✅ | ✅ | none |

**Gate result**: PASS.

## Project Structure

### Documentation (this feature)

```text
specs/003-rbac-permissions/
├── plan.md  research.md  data-model.md  quickstart.md  tasks.md
├── contracts/endpoints.md
└── checklists/requirements.md
```

### Source Code

```text
server/
├── prisma/schema.prisma                     # Permission, RolePermission, UserRole, PermissionScope; @@map on all models
├── prisma/migrations/2026092112_rbac_permissions/migration.sql
├── scripts/seed.ts                          # + catalogue sync, six system roles, owner assignment
├── src/config/permissions.ts                # PERMISSION_CATALOGUE, QUALIFIERS, DEFAULT_ROLE_GRANTS (§20 in code)
├── src/middleware/role.middleware.ts        # real requirePermission (+ requireRoles kept)
├── src/modules/permission/permission.{routes,controller,service,repository,validator,constants}.ts
├── src/modules/role/*                       # GET /:id, PUT /:id/permissions, grants in payloads, org scoping
├── src/modules/user/*                       # role_ids on create, PUT /:id/roles, roles in payloads, org scoping
├── src/modules/auth/*                       # roles in JWT + roles/permissions in login payload
├── src/modules/organization/*               # POST re-opened, provisions default roles
├── src/app.ts                               # mounts /api/v1/permissions
├── src/server.ts                            # catalogue sync at boot
└── tests/                                   # matrix, rbac endpoints, naming; updated setup/auth.ts

client/src/
├── api/{auth,users,roles,permissions}.ts
├── hooks/usePermissions.ts                  # can(resource, action)
├── components/RequirePermission.tsx         # route guard → redirect
├── layout/{navigation.ts,Sidebar.tsx}       # permission-aware nav, role name in profile block
├── pages/{AdminUsers,AdminRoles,PatientsList}.tsx
└── test/…                                   # AdminRoles, role assignment, nav gating, can()
```

**Structure Decision**: web application; the new `permission` module owns the catalogue endpoint and the grant-resolution query the middleware calls (service → repository), keeping Prisma out of middleware.

## Complexity Tracking

None — no constitution deviations.
