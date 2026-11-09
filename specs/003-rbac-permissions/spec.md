# Feature Specification: Role-Based Access Control

**Feature Branch**: `003-rbac-permissions`

**Created**: 2026-09-21

**Status**: Ready for planning

**Input**: User description: "Role-based access control — implements Spec §6 Module 2 (Role, Permission, UserRole, RolePermission entities; default roles Owner/Admin/Doctor/Assistant/Receptionist/Accountant; business rules 1–5) and §20 Permission Matrix including the (a) own-records-only and (b) limited-view qualifiers; covers phases.md Phase 1 "Permission middleware (RBAC)" and the Users & Roles ⚠ (User–Role relation not in DB schema). Add the permission tables and seed the default system roles per organisation, include role slugs in the JWT payload, implement requirePermission(resource, action) for real, expose GET /api/v1/permissions and PUT /api/v1/roles/:id/permissions and PUT /api/v1/users/:id/roles, and add an admin UI to assign roles and view the permission matrix. Every existing route must be guarded according to §20."

**Spec sections implemented**: §6 Module 2 (entities Role, Permission, UserRole, RolePermission; Default Roles & Permissions; business rules 1–5; endpoints `PUT /users/:id/roles`, `PUT /roles/:id/permissions`, `GET /permissions`), §20 Permission Matrix, §19 (indexes, snake_case tables per App. A — retiring the constitution's "PascalCase table names" drift), §5 (organisation creation re-opened behind the matrix).

> **Amended 2026-11-06 (DOC-02):** The "organisation creation re-opened behind the matrix" part (here and in FR-007) was superseded by 027: there is no `POST /organizations`; `provisionTenant` in the operator console creates the organisation and its six system roles (`server/src/modules/platform-tenant/platform-tenant.service.ts:465`).

**phases.md items covered**: Phase 1 "Permission middleware (RBAC)", "Users & Roles CRUD" ⚠, "Admin — User management UI" ⚠ (role assignment), "Organization & Branch CRUD" ⚠ (`POST /organizations` re-opened), Phase 0 "Database Schema Design" ⚠ (table naming).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every request is checked against the permission matrix (Priority: P1)

A receptionist, doctor, accountant or assistant signs in and uses the system. Each API request they make is allowed or refused exactly as the §20 matrix says: a receptionist can register and edit patients but cannot delete them or see users; a doctor can read patients but not create them; an accountant can read patients and nothing else in this release; only an owner can change organisation settings. A user whose account has been deactivated is refused on their very next request even if their token is still valid.

**Why this priority**: the product is unusable in a real clinic while any authenticated user can do everything. This is the security core every later module (appointments, encounters, billing) relies on.

**Independent Test**: sign in as each of the six default roles and call every existing endpoint; the responses match the §20 table cell for cell (200/201 where ✅, 403 where ❌).

**Acceptance Scenarios**:

1. **Given** a user holding only the `receptionist` role, **When** they `POST /api/v1/patients`, **Then** the patient is created (201).
2. **Given** the same receptionist, **When** they `DELETE /api/v1/patients/:id` or `GET /api/v1/users`, **Then** they receive the 403 envelope with the localised "Insufficient permissions" message.
3. **Given** a user holding only the `doctor` role, **When** they `GET /api/v1/patients`, **Then** 200; **When** they `POST /api/v1/patients`, **Then** 403.
4. **Given** a user holding only the `admin` role, **When** they `PUT /api/v1/organizations/:id`, **Then** 403; **When** the `owner` does it, **Then** 200.
5. **Given** a user whose status was set to `inactive` after signing in, **When** they make any authenticated request, **Then** 401 with the "account is not active" message.
6. **Given** a user with two roles, **When** either role grants the permission, **Then** the request is allowed (grants are additive).

---

### User Story 2 - Administrators assign roles to users (Priority: P1)

An owner or admin opens *Users*, creates a new staff member and picks one or more roles for them. Later they can change a user's roles. Every user always has at least one role; the last owner of an organisation cannot lose the owner role.

**Why this priority**: without assignment the matrix cannot be applied to real people; it ships together with US1.

**Independent Test**: create a user with the `doctor` role through the UI, sign in as them, confirm the doctor permissions apply; change the role to `receptionist` and confirm the new permissions apply on the next request without re-login.

**Acceptance Scenarios**:

1. **Given** the *Add user* dialog, **When** the admin submits without choosing a role, **Then** an inline error "at least one role is required" is shown and nothing is created.
2. **Given** a user with role `doctor`, **When** an admin replaces their roles with `[receptionist]`, **Then** `GET /users/:id` shows `roles: [receptionist]` and the user's next request is evaluated with receptionist permissions.
3. **Given** roles from another organisation, **When** an admin tries to assign one of them, **Then** 400 "invalid value" for `role_ids`.
4. **Given** the only user holding `owner`, **When** anyone tries to remove the owner role from them, **Then** 409 "the organisation must keep at least one owner".
5. **Given** the users table, **Then** each row shows the user's role names as badges.

---

### User Story 3 - Administrators view and customise the permission matrix (Priority: P2)

An owner or admin opens *Roles*, sees the six system roles plus any custom roles, and for each role a matrix of resources × actions with the granted cells ticked. They can tick/untick cells on any role except `owner` (which always has everything), create a custom role, and pick a qualifier for cells that support one (own records only / summary only / financial only).

**Why this priority**: the defaults already match the spec; customisation is valuable but not blocking.

**Independent Test**: untick "Patients → Create" on the `receptionist` role, sign in as a receptionist, confirm `POST /patients` now returns 403; tick it back, confirm 201.

**Acceptance Scenarios**:

1. **Given** the Roles page, **When** it loads, **Then** the `receptionist` row shows exactly the §20 cells ticked (Patients read/create/update, Appointments read/create/update/delete, Branch read, Treatment Plans read (summary), Services read, Invoices read/create, Payments read/create, Documents upload, Messages read/send).
2. **Given** the `owner` role, **When** the admin tries to change a cell, **Then** the controls are disabled and the API refuses with 409 "owner permissions cannot be changed".
3. **Given** a system role such as `doctor`, **When** the admin saves a changed matrix, **Then** 200 and the change applies to every doctor immediately.
4. **Given** the "New role" form, **When** the admin enters name "Lab Tech" and slug `lab_tech`, **Then** a custom, deletable role appears with no permissions.
5. **Given** a request body naming a resource/action pair that does not exist in the catalogue, **Then** 400 with the offending field.

---

### User Story 4 - The interface only offers what the user may do (Priority: P3)

Signed-in users see only the navigation entries and primary actions their permissions allow (e.g. a doctor does not see *Administration*; a receptionist sees no *Delete* on patients). The sidebar profile block shows the user's role name.

**Why this priority**: purely a convenience layer over US1; the API remains the enforcement point.

**Independent Test**: sign in as a doctor — the Administration section is absent and *Add patient* is hidden; sign in as owner — both present.

**Acceptance Scenarios**:

1. **Given** a user without `users:read` and `roles:read`, **When** the shell renders, **Then** the Administration section is not in the sidebar and `/admin/users` redirects to the dashboard.
2. **Given** a user without `patients:create`, **When** the Patients list renders, **Then** the *Add patient* button is absent.
3. **Given** the login response, **Then** it carries `roles` (slugs) and `permissions` (`resource:action` strings) so the client needs no extra request.

---

### Edge Cases

- **Two roles, conflicting qualifiers**: a doctor+admin holding `appointments:read` as "own" and "all" gets the most permissive scope ("all").
- **Role deleted while assigned**: deleting a custom role is refused (409) while any user still holds it.
- **Token issued before a role change**: permissions are resolved from the database on every request, so the JWT roles are informational; the next request already reflects the change.
- **Organisation with no owner after data migration**: existing users without roles are not granted anything automatically except by `npm run seed`, which gives the bootstrap admin the `owner` role; the migration provisions the six system roles for every existing organisation.
- **Permission catalogue drift**: the catalogue in code is the source of truth; the server synchronises it into the database at start-up, so a new resource added by a later feature appears without a data migration.
- **Self-lockout**: an owner cannot remove their own `owner` role if they are the last owner (409); admins cannot grant or remove the `owner` role at all (only owners can).
- **Cross-tenant access**: every user/role lookup is scoped to the caller's organisation — a valid id from another organisation yields 404.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST persist permissions as a catalogue of `resource` × `action` pairs derived from §20 (one row per pair), roles-to-permissions grants with an optional scope qualifier (`all` default, `own`, `summary`, `financial`), and users-to-roles assignments.
- **FR-002**: Every organisation MUST have the six system roles `owner`, `admin`, `doctor`, `assistant`, `receptionist`, `accountant` (`is_system = true`) with grants equal to §20; they are created when an organisation is created, by the bootstrap seed, and by the migration for organisations that already exist.
- **FR-003**: System roles MUST NOT be deletable; their name/description/grants MAY be edited, except the `owner` role whose grants are fixed to the full catalogue.
- **FR-004**: A user MUST hold at least one role: creation requires `role_ids` (≥1) and replacement requires ≥1; an organisation MUST keep at least one active user holding `owner`.
- **FR-005**: Roles assigned to a user MUST belong to the user's organisation; grants MUST reference catalogue pairs; violations are validation errors (400).
- **FR-006**: `requirePermission(resource, action)` MUST resolve the caller's *current* grants from the database on each request (no caching in this release), answer 401 when the user no longer exists or is not `active`, 403 when no held role grants the pair, and otherwise expose the effective scope (most permissive across roles) to the controller.
- **FR-007**: Every existing route MUST be guarded per §20: organisation read/write, branch read/write, users read/write, roles read/write, patients read/create/update/delete. `POST /api/v1/organizations` is re-opened behind `organization:write` and provisions the six system roles for the new organisation.
  > **Amended 2026-11-06 (DOC-02):** the `POST /api/v1/organizations` clause is superseded by 027 - the route is gone (`organization.routes.ts:13-14`); role provisioning now runs in `platform-tenant.service.ts:465` (`provisionTenant`).
- **FR-008**: The API MUST expose `GET /permissions` (catalogue grouped by resource, with the allowed qualifiers per pair), `GET /roles/:id` and `GET /roles` (with grants), `PUT /roles/:id/permissions` (replace all grants), `PUT /users/:id/roles` (replace all roles), and include `roles` on user payloads.
- **FR-009**: The login response and JWT MUST include the user's role slugs; the login response MUST additionally include the effective `permissions` list.
- **FR-010**: The client MUST provide a `can(resource, action)` helper fed by the login payload, hide navigation/actions the user lacks, and redirect unauthorised admin routes to the dashboard; the API remains the enforcement point.
- **FR-011**: The client MUST offer role selection (multi-select) when creating a user and an *Edit roles* action per user, and a *Roles* admin page listing roles with an editable resource × action matrix (with qualifier selection where allowed) and a *New role* form.
- **FR-012**: Database tables MUST follow App. A (snake_case plural); the ten existing tables are renamed in place (no data loss) and all new tables are born compliant. Every table carries `created_at`/`updated_at`.
- **FR-013**: All new strings MUST exist in both `en` and `ar` on server and client.
- **FR-014**: Deleting a role that is still assigned MUST be refused (409).

### Key Entities

- **Permission**: `id`, `resource`, `action`, `description`; unique (`resource`, `action`).
- **RolePermission**: `role_id`, `permission_id`, `scope` (all/own/summary/financial); PK (`role_id`, `permission_id`).
- **UserRole**: `user_id`, `role_id`; PK (`user_id`, `role_id`).
- **Role** (existing): gains `updated_at` and unique (`organization_id`, `slug`).

## Success Criteria *(mandatory)*

- **SC-001**: An automated matrix test drives all six default roles against every guarded route and matches §20 cell for cell.
- **SC-002**: Changing a role's grants or a user's roles takes effect on the next request (no re-login) — verified by test.
- **SC-003**: A deactivated user is refused within one request of deactivation.
- **SC-004**: No default-role user can reach an endpoint §20 marks ❌; no ❌ appears where §20 marks ✅ (zero false negatives) in the matrix test.
- **SC-005**: The dev database migrates in place: row counts identical before/after, all tables snake_case plural, `prisma migrate diff` reports no drift.
- **SC-006**: The admin can assign roles and edit a matrix end-to-end in the UI in both languages (client tests + manual walk-through).

## Assumptions

- Qualifier semantics: `own` = records where the user is the provider/creator; `summary` = read without financial detail; `financial` = financial reports only. Enforcing these filters is the job of the modules that own those resources (007+); this feature stores and exposes the scope.
- The bootstrap user (`admin@clinic.com`) becomes `owner`; the legacy `super_admin` slug is retired (renamed to `owner` where present).
- Custom roles have no qualifiers restriction: any pair may be granted with any allowed qualifier.
- Redis caching of grants is deferred to Phase 6 "Redis caching implementation".
