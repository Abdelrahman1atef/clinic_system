# Data Model — 003 rbac-permissions

## 1. New entities

### permissions

| Column | Type | Constraints |
|---|---|---|
| id | uuid | PK, default gen |
| resource | varchar | required |
| action | varchar | required |
| description | text | optional |
| created_at / updated_at | timestamp(3) | auto |

Unique (`resource`, `action`). Populated from `PERMISSION_CATALOGUE` (upsert at boot and seed).

### role_permissions

| Column | Type | Constraints |
|---|---|---|
| role_id | uuid | FK → roles.id ON DELETE CASCADE |
| permission_id | uuid | FK → permissions.id ON DELETE CASCADE |
| scope | `PermissionScope` | default `all` |
| created_at | timestamp(3) | auto |

PK (`role_id`, `permission_id`). Index (`permission_id`).

### user_roles

| Column | Type | Constraints |
|---|---|---|
| user_id | uuid | FK → users.id ON DELETE CASCADE |
| role_id | uuid | FK → roles.id ON DELETE CASCADE |
| created_at | timestamp(3) | auto |

PK (`user_id`, `role_id`). Index (`role_id`).

### enum PermissionScope

`all` · `own` (§20 note a) · `summary` (note b) · `financial` (note c)

## 2. Changed entities

- **roles**: `+ updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP` (Prisma `@default(now()) @updatedAt`); `+ UNIQUE (organization_id, slug)`.
- **Ten renamed tables** (App. A): Organization→`organizations`, Branch→`branches`, User→`users`, Role→`roles`, Room→`rooms`, WorkingHours→`working_hours`, Holiday→`holidays`, Service→`services`, Patient→`patients`, Appointment→`appointments` (Prisma `@@map`).

## 3. Permission catalogue (§20 transcribed)

| resource | actions | qualifiers allowed |
|---|---|---|
| organization | read, write | — |
| branches | read, write | — |
| users | read, write | — |
| roles | read, write | — |
| patients | read, create, update, delete | — |
| appointments | read, create, update, delete | read: own · update: own |
| encounters | read, create, update | read: own · update: own |
| dental_chart | read, write | — |
| treatment_plans | read, write | read: summary |
| services | read, write | — |
| invoices | read, create, update | read: summary |
| payments | read, create, refund | — |
| documents | read, upload | — |
| messages | read, send | read: summary |
| segmentation | read, write | — |
| reports | read | read: summary, financial |
| audit_logs | read | — |

39 pairs (17 resources).

> **Amended 2026-11-06 (DOC-02):** This table is the catalogue as of 003 only. The authoritative catalogue and default grants are `PERMISSION_MATRIX` in `server/src/config/permissions.ts` (98 `row(...)` entries over 39 resources at this date) and MVP spec §20. Notably `admin` no longer gets "every pair except organization:write": it is denied the owner-only resources `subscription`, `support_access`, `tenant_data` (`OWNER_ONLY_RESOURCES`, line 245) and the owner-only pairs (`OWNER_ONLY_PAIRS`, line 253, e.g. `domains:write`).

## 4. Default grants (§20 rows → roles)

| Role | Grants (scope ≠ all in parentheses) |
|---|---|
| owner | every pair |
| admin | every pair except `organization:write` |
| doctor | branches:read, patients:read, appointments:read(own)/create/update(own), encounters:read(own)/create/update(own), dental_chart:read/write, treatment_plans:read/write, services:read, invoices:read(summary), documents:read/upload, messages:read(summary)/send, reports:read(summary) |
| assistant | branches:read, patients:read, appointments:read(own), encounters:read(own), dental_chart:read, treatment_plans:read, services:read, documents:read/upload |
| receptionist | branches:read, patients:read/create/update, appointments:read/create/update/delete, treatment_plans:read(summary), services:read, invoices:read/create, payments:read/create, documents:upload, messages:read/send |
| accountant | branches:read, patients:read, treatment_plans:read, services:read, invoices:read/create/update, payments:read/create/refund, reports:read(financial) |

## 5. Guard map for existing routes

| Route | Permission |
|---|---|
| POST /organizations, PUT /organizations/:id | organization:write |
| GET /organizations/:id | organization:read |
| GET /branches, GET /branches/:id | branches:read |
| POST/PUT/DELETE /branches | branches:write |
| GET /users, GET /users/:id | users:read |
| POST/PUT/DELETE /users, PUT /users/:id/roles | users:write |
| GET /roles, GET /roles/:id, GET /permissions | roles:read |
| POST/PUT/DELETE /roles, PUT /roles/:id/permissions | roles:write |
| GET /patients, /patients/search, /patients/:id | patients:read |
| POST /patients | patients:create |
| PUT /patients/:id | patients:update |
| DELETE /patients/:id | patients:delete |

## 6. Locale keys (en + ar)

Server `errors`: `account_inactive` (exists), `owner_role_locked`, `last_owner`, `role_in_use`, `owner_role_restricted`, `permission_not_found`. `messages`: `role_permissions_updated`, `user_roles_updated`. `fields`: `role_ids`, `permissions`, `resource`, `action`, `scope`.

Client `roles`: `title, add_role, role_name, slug, description, permissions, select_role, system, custom, owner_locked, saved, new_role_title, no_qualifier, scope_all, scope_own, scope_summary, scope_financial, delete_role, in_use`; `resources.*` (17), `actions.*` (8); `users`: `roles, edit_roles, edit_roles_title, roles_required, roles_saved`; `nav`: unchanged; `common`: `access_denied`.
