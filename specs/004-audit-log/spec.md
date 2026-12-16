# Feature Specification: Audit Log

**Feature Branch**: `004-audit-log`

**Created**: 2026-09-21

**Status**: Ready for planning

**Input**: User description: "Audit log — implements Spec §17 Module 13 (AuditLog entity, changes JSON structure, immutable write-only storage, middleware capturing all writes, login/logout and sensitive reads, non-blocking queued writes) with the §19 indexes; covers phases.md Phase 1 "Audit log middleware". Introduce Winston for structured logging and Bull (Redis) for the non-blocking audit queue, persist entries with before/after diffs (never password fields), expose the three GET /api/v1/audit-logs endpoints restricted to Owner/Admin, and add an admin Audit Log page with filters by entity, user and date."

**Spec sections implemented**: §17 Module 13 (entity, changes structure, implementation notes, endpoints, business rules 1, 3, 4, 5), §19 indexes `audit_logs (entity_type, entity_id)` and `(user_id, created_at)`, §2 Logging (Winston) and Queue (Bull), §20 row "Audit Logs — Read: Owner, Admin".

**phases.md items covered**: Phase 1 "Audit log middleware"; groundwork for Phase 5 "Background job processor (Bull)".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every change is recorded automatically (Priority: P1)

Whatever a staff member creates, updates or deletes through the system — a patient, a user, a role's grants, an organisation setting — is recorded with who did it, when, from which address, and for updates exactly which fields changed from what to what. Sign-ins and sign-outs are recorded too, as are views of a patient record. Nobody has to remember to "log" anything: the record is produced by the platform, and it never contains passwords.

**Why this priority**: accountability is a legal expectation for clinical software and the foundation for the security audit in Phase 6.

**Independent Test**: update a patient's phone through the API, then read the audit log: one `update` entry for that patient with `changes.phone = { before, after }`, the actor's id, IP and user agent.

**Acceptance Scenarios**:

1. **Given** a receptionist updates a patient's phone and city, **When** the request succeeds, **Then** within one second an `update` entry exists for entity `patient` with exactly `phone` and `city` in `changes` (before/after) and nothing else.
2. **Given** an owner changes a user's password through `PUT /users/:id`, **Then** the entry's `changes` contains neither `password` nor `password_hash`.
3. **Given** a user creates a patient, **Then** a `create` entry exists whose `entity_id` is the new patient's id.
4. **Given** a user signs in / signs out, **Then** `login` / `logout` entries exist with the user as both actor and entity.
5. **Given** a doctor opens a patient profile (`GET /patients/:id`), **Then** a `read` entry exists (sensitive read); listing patients does not produce entries.
6. **Given** a request fails validation or authorisation (4xx), **Then** no entry is produced.
7. **Given** the request completed, **Then** the response was not delayed by the audit write (entries are queued and persisted asynchronously).

---

### User Story 2 - Administrators review the trail (Priority: P1)

An owner or admin opens *Audit log*, sees the newest entries first, and narrows them by entity type, action, user and date range. From a patient's or user's entry they can open the full history of that entity. Each entry shows the actor, the action, the entity and — for updates — a readable list of changed fields.

**Why this priority**: the trail is worthless if nobody can read it; ships with US1.

**Independent Test**: as owner, filter the page to entity `patient` and action `update`; only matching rows remain; expand a row and see the field diffs.

**Acceptance Scenarios**:

1. **Given** the Audit log page, **When** it loads, **Then** entries appear newest first with time, user, action badge, entity and description, paginated 20 per page.
2. **Given** filters entity=`user`, action=`update`, **Then** only such entries are listed and the URL/API call carries the filters.
3. **Given** an entry with `changes`, **When** the row is expanded, **Then** each changed field shows its before and after value.
4. **Given** a receptionist, **When** they call `GET /audit-logs`, **Then** 403; the *Audit log* navigation item is hidden for them.
5. **Given** `GET /audit-logs/entity/patient/:id` and `GET /audit-logs/user/:id`, **Then** entries are returned newest first, scoped to the caller's organisation.

---

### User Story 3 - The trail cannot be altered (Priority: P2)

No API allows editing or deleting entries, and even a direct database statement to update or delete an audit row is refused.

**Independent Test**: `UPDATE audit_logs SET action = 'read'` and `DELETE FROM audit_logs` both fail with a database error.

**Acceptance Scenarios**:

1. **Given** any role, **Then** there is no PUT/PATCH/DELETE route under `/audit-logs` (404).
2. **Given** a raw UPDATE or DELETE on `audit_logs`, **Then** the database raises "audit logs are immutable".

---

### Edge Cases

- **Queue unavailable** (Redis down): the entry is written directly, synchronously after the response, and a warning is logged — nothing is lost, latency impact is accepted as degraded mode.
  > **Amended 2026-11-06 (DOC-02):** For an authenticated request this case is unreachable: with Redis down `authenticate` answers 503 `errors.service_unavailable` first (`server/src/middleware/auth.middleware.ts:83`). The direct write (`modules/audit/audit.service.ts:135-143`) covers only a queue `add` failure after authentication.
- **Actor unknown**: only successful, authenticated requests produce entries (a failed login has no actor and is not an audit entry; it stays in the application log).
- **Entity id unknown**: writes whose response carries no `data.id` (none today) are recorded with `entity_id` of the actor and the URL in the description.
- **Large payloads**: `changes` compares top-level fields; arrays/objects are compared as JSON and stored whole (e.g. `roles`, `allergies`).
- **Reads of lists**: only single-record sensitive reads (patient profile; later invoices) are recorded — list endpoints are not.
- **Test isolation**: the audit queue name is per environment (`audit-test`) and drained on test reset.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST persist audit entries with `organization_id`, `branch_id?`, `user_id`, `action` (create/read/update/delete/login/logout/export/print), `entity_type`, `entity_id`, `description`, `changes?` (JSON `{ field: { before, after } }`), `ip_address?`, `user_agent?`, `created_at`, indexed on (`entity_type`, `entity_id`) and (`user_id`, `created_at`).
- **FR-002**: A global middleware MUST record every successful (2xx) POST/PUT/PATCH/DELETE as create/update/delete, `POST /auth/login` as `login`, `POST /auth/logout` as `logout`, and `GET /patients/:id` as `read`; 4xx/5xx responses produce no entry.
  > **Amended 2026-11-06 (DOC-02):** "every successful write" holds for routes in the audit registry or recorded by their own service (`selfAudited`); `PUT /providers/:id/schedule`, unregistered when 004/007 were written, is now self-audited as `provider_schedule` (`modules/provider/provider.service.ts:73-90`, `modules/audit/audit.registry.ts:271-272`).: For update actions the entry MUST carry the diff of top-level fields between the record before the request and the record returned by it; `password`, `password_hash` and `updated_at` are never included.
- **FR-004**: Entries MUST be written asynchronously through a Redis-backed queue (Bull); if enqueueing fails the entry MUST be written directly and a warning logged.
- **FR-005**: `audit_logs` MUST be immutable at the database level (trigger refusing UPDATE/DELETE) and the API MUST expose no write route for it.
- **FR-006**: The API MUST expose `GET /audit-logs` (filters `entity_type`, `action`, `user_id`, `from`, `to`, pagination `skip/take` default 20/max 100), `GET /audit-logs/entity/:type/:id`, `GET /audit-logs/user/:id`, all behind `audit_logs:read` (Owner, Admin), org-scoped, newest first, each entry embedding the actor's `id`, `first_name`, `last_name`, `email`.
- **FR-007**: The server MUST log through a structured logger (Winston) with a configurable level (`LOG_LEVEL`), JSON output in production, quiet under test **except error-level records** - a failing test must be able to read what broke (amended 2026-12-16, #19: the logger was silenced under test and an unexpected 500 arrived with no class, route or stack); `console.*` calls in server code are replaced.
- **FR-008**: The client MUST offer *Audit log* under Administration for users holding `audit_logs:read`, with filters (entity type, action, user, date range), pagination, action badges and expandable field diffs; entity types, actions and descriptions are localised.
- **FR-009**: All new strings exist in `en` and `ar`.

### Key Entities

- **AuditLog** (`audit_logs`): as FR-001; `AuditAction` enum.

## Success Criteria *(mandatory)*

- **SC-001**: Automated tests prove create/update/delete/login/logout/read entries for the existing modules, the exact diff content, and the absence of password fields.
- **SC-002**: The response of an audited write completes before its entry exists (asynchrony observable in test), and the entry exists within 1 s.
- **SC-003**: Raw UPDATE/DELETE on `audit_logs` fail (test).
- **SC-004**: Receptionist/doctor/assistant/accountant get 403 on all three endpoints; owner/admin get 200 (matrix test extended).
- **SC-005**: Client page tests cover filters, pagination call, diff expansion, Arabic rendering.

## Assumptions

- `export`/`print` actions are reserved for later modules (reports, invoices).
- Sensitive reads today = single patient reads; invoices/payments join in 013.
- One API process runs the queue worker (single-instance MVP); a separate worker process is a deployment option later.
