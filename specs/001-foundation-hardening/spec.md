# Feature Specification: Foundation Hardening

**Feature Branch**: `001-foundation-hardening`

**Created**: 2026-09-20

**Status**: Draft

**Input**: User description: "Foundation hardening: bring the existing server and client into compliance with the constitution before new modules are added — implements Spec §2 (tech stack), §3 (module structure), §19 (database design & migrations) and Appendix A; covers phases.md Phase 0 "Database Schema Design (DDL/Prisma)" baseline and the ⚠ items in Phase 1. Scope: (1) create a baseline Prisma migration from the current schema and switch from `prisma db push` to `prisma migrate dev`; (2) add a repository layer (`*.repository.ts`) to the auth, organization, branch, role, user and patient modules so Prisma is called only from repositories, and add validators to every write endpoint; (3) route every response — including validateRequest, auth/role middleware and errorHandler — through utils/response.ts; (4) move express, cors, dotenv, bcryptjs and jsonwebtoken from devDependencies to dependencies; (5) add a shared axios instance in client/src/api/ with base URL from VITE_API_URL and remove hardcoded API_URL constants; (6) replace raw <input>/<select>/<button> tags in PatientsList, AdminUsers, AddPatient, MainLayout and ErrorBoundary with design-system components (adding a Select primitive); (7) bring the ar locale to parity with en (appointments, users, roles, settings namespaces) and localise express-validator messages; (8) set up the test harness — Jest + Supertest for the server against a test database, Vitest + React Testing Library for the client — with at least one passing test per existing module; (9) protect POST /api/v1/organizations with authentication. No new business features."

> The input above names concrete tools because the constitution already fixes them. The
> requirements below are written as outcomes; the technical plan maps each to those tools.

**Implements**: MVP Spec §2 (Tech Stack & Key Architecture Decisions), §3 (Backend Module Structure, Frontend Structure), §19 (Database Design Overview — Schema Strategy, Migrations), Appendix A (Naming Conventions), Appendix B (Environment Variables); `docs/rules.md` §2–§8.

**Covers `phases.md`**: Phase 0 "Database Schema Design (DDL/Prisma)" (baseline only — missing entities are added by later features); Phase 1 ⚠ items on "PostgreSQL schema + migrations", "Organization & Branch CRUD", "Error handling & validation framework", "Localization infrastructure", "Design system components", "Standardized API response wrapper", and the new "Test harness" item.

## Clarifications

### Session 2026-09-20

- Q: Should this feature convert the free-text status/type columns into typed database enums? → A: Only the seven columns owned by the six existing modules (`Organization.status`, `Branch.status`, `User.status`, `Patient.status`, `Patient.gender`, `Patient.blood_type`, `Patient.referral_source`), as a second recorded change after the exact baseline; `Room`, `Service` and `Appointment` columns are left to features 005/006/012.
- Q: Until role-based permissions arrive (feature 002), who may create an organisation through the API? → A: Nobody. The endpoint requires sign-in and then refuses every caller with the standard "forbidden" answer; organisations are created only by the seed/bootstrap step. Feature 002 re-enables it for Owner/super-admin.
- Q: How should the web app show a rejection with several invalid fields? → A: Inline — each invalid field shows its localised message directly under the control (the shared text field and drop-down controls expose an error slot) — plus a short summary banner at the top of the form.

## User Scenarios & Testing *(mandatory)*

The "users" of this feature are the people who build, operate and use the clinic system today:
the **development team** (who must add 12 more modules on this foundation), the **operator** who
installs the system for a clinic, and the **Arabic-speaking clinic staff** who already use the
existing screens.

### User Story 1 - Reproducible database from recorded history (Priority: P1)

An operator or developer sets up the clinic system on a fresh machine (or a new environment such
as staging) and obtains a database whose structure exactly matches production, by replaying a
recorded, reviewable history of schema changes — never by hand-syncing the structure from a live
database. Existing development databases keep their data and are simply marked as already up to
date.

**Why this priority**: Every later feature adds tables. Without a recorded history, two
environments silently diverge and data migrations become guesswork. This is the prerequisite for
all schema work in Phases 2–5 and is explicitly demanded by the constitution (Principle VI).

**Independent Test**: Provision an empty database, run the documented setup, and compare the
resulting structure with the reference structure — they must be identical. Then run the same
setup against an existing development database and confirm no data is lost and no change is
attempted.

**Acceptance Scenarios**:

1. **Given** an empty database and a clean checkout, **When** the documented setup is run,
   **Then** the database contains every table, column, constraint and index that the current
   system expects, and the setup reports which recorded changes were applied.
2. **Given** a development database that was created before this feature (by direct structure
   sync), **When** the documented baseline step is run, **Then** the database is recognised as
   already up to date, no tables are recreated, and existing patients and users remain intact.
3. **Given** the recorded history, **When** a developer attempts the old "direct sync" shortcut,
   **Then** project documentation and scripts steer them to the recorded-history workflow instead
   (the shortcut is no longer offered as a project command).

---

### User Story 2 - Every API answer speaks the same language (Priority: P1)

A client application (today the web app; tomorrow a mobile app) calls any endpoint and always
receives the same response shape — for success, for invalid input, for missing or expired
credentials, and for unexpected failures — with a human-readable message in the caller's
language. Nobody can create a new clinic organisation without being signed in.

**Why this priority**: The web app already relies on the one envelope; today validation
failures and authentication failures bypass it and break the client's error handling.
Unauthenticated organisation creation is an open door in a system that stores patient data.

**Independent Test**: Call every existing endpoint in four ways — valid request, invalid input,
no credentials, expired credentials — and verify each response conforms to the single envelope
and carries a message in the requested language. Attempt to create an organisation without
signing in and verify it is refused with the standard "not authenticated" answer.

**Acceptance Scenarios**:

1. **Given** a request with invalid input (e.g. a patient without a phone number), **When** it is
   submitted, **Then** the response uses the standard envelope, indicates a validation error,
   lists each offending field with a localised message, and uses the "bad request" status.
2. **Given** a request without credentials to any protected endpoint, **When** it is sent,
   **Then** the response uses the standard envelope with a localised "authentication required"
   message and the "unauthorised" status.
3. **Given** an anonymous caller, **When** they try to create an organisation, **Then** the
   request is refused exactly as in scenario 2.
3a. **Given** a signed-in caller of any kind, **When** they try to create an organisation,
   **Then** the request is refused with the standard envelope, a localised "forbidden" message
   and the "forbidden" status (creation is disabled until role-based permissions exist).
4. **Given** an unexpected server failure, **When** it occurs in production mode, **Then** the
   response uses the standard envelope with a generic localised message and never exposes
   internal details (stack traces, file paths).
5. **Given** the request header asks for Arabic, **When** any of the above occurs, **Then** the
   message is in Arabic; when it asks for English, the message is in English.

---

### User Story 3 - A safety net before every change (Priority: P2)

A developer runs one command in the server workspace and one in the client workspace and gets a
clear pass/fail verdict from automated checks covering each existing module. The checks run
against an isolated test database so they never touch development or clinic data. From this
feature on, "done" means the checks pass.

**Why this priority**: The constitution (Principle IX) forbids shipping a feature without tests;
no harness exists today, so every later feature would otherwise start by building one.

**Independent Test**: Run the server test command and the client test command on a clean
checkout with the documented local infrastructure running; both complete successfully and report
at least one passing check for each existing module.

**Acceptance Scenarios**:

1. **Given** a clean checkout and the local database/cache running, **When** the server test
   command is run, **Then** it completes with all checks passing and at least one check exists
   for each of: authentication, organisations, branches, users, roles, patients.
2. **Given** the client workspace, **When** the client test command is run, **Then** it completes
   with all checks passing and at least one check covers the shared form controls and the
   sign-in screen.
3. **Given** the tests are running, **When** they create or modify records, **Then** the
   development database is untouched (tests use a separate, disposable database).
4. **Given** a developer breaks an existing behaviour (e.g. removes the phone requirement),
   **When** the tests run, **Then** at least one check fails and names the behaviour.

---

### User Story 4 - Arabic staff never see English (Priority: P2)

A receptionist using the system in Arabic sees Arabic everywhere on the existing screens —
including field-level validation messages returned by the server and the message shown when the
application hits an unexpected error. Every translatable text that exists in English also exists
in Arabic, and an automated check keeps it that way.

**Why this priority**: Arabic is the primary language of the target clinics (constitution
Principle III). English leaking into validation and error messages undermines trust in the
product even though the main screens are translated.

**Independent Test**: Switch the application to Arabic, trigger each validation error on the
patient registration form and the user creation form, and trigger the application error screen;
confirm no English text appears. Run the automated locale parity check and confirm it passes.

**Acceptance Scenarios**:

1. **Given** the interface is in Arabic, **When** a form is submitted with invalid data, **Then**
   every field message shown is in Arabic.
1a. **Given** a form submitted with two or more invalid fields, **When** the server rejects it,
   **Then** each invalid field shows its own message directly beneath the control and a short
   summary banner appears at the top of the form; valid fields show no message.
2. **Given** the interface is in Arabic, **When** an unexpected error occurs in the app, **Then**
   the recovery screen text and its button are in Arabic.
3. **Given** the two translation catalogues, **When** the parity check is run, **Then** every key
   present in English is present in Arabic (and vice-versa), and the check fails if a key is
   missing from either.

---

### User Story 5 - One consistent set of controls (Priority: P3)

Clinic staff experience identical behaviour for every text field, drop-down and button across
the existing screens: the same look, the same required-field indicator, the same right-to-left
alignment in Arabic, the same keyboard behaviour. Developers have a drop-down control available
in the design system so they never need to hand-build one.

**Why this priority**: Consistency reduces training time and errors for reception staff, and
the constitution (Principle IV) forbids hand-built controls; five screens currently violate it.

**Independent Test**: Inspect every existing page and layout for hand-built controls (none may
remain) and exercise the drop-down on the patient registration form in both languages.

**Acceptance Scenarios**:

1. **Given** the patient registration form in Arabic, **When** the gender drop-down is opened,
   **Then** the options are in Arabic, right-aligned, and the selected value is submitted
   correctly.
2. **Given** the existing screens, **When** an automated check scans page and layout components
   for hand-built form controls or buttons, **Then** it finds none.
3. **Given** the shared controls, **When** a field is marked required and left empty, **Then**
   the same localised required-field message appears on every form.

---

### User Story 6 - Deployable to any host, maintainable by any developer (Priority: P3)

An operator points the web application at a backend running on a different host by changing a
single configuration value — no code edits. A production installation that includes only
runtime packages starts and serves requests. A developer opening any server module finds the
same internal structure (request handling, business rules, data access, input checking) and can
locate data-access code in one predictable place per module.

**Why this priority**: These are the enablers for the pilot deployment (Phase 6) and for the
twelve modules still to be written; fixing them later means touching every module twice.

**Independent Test**: Build the web app with a non-default backend address and confirm it calls
that address; perform a production-only install of the server and start it; verify each existing
module exposes the four expected internal layers and that data access happens only in the
designated layer.

**Acceptance Scenarios**:

1. **Given** a backend address supplied by configuration, **When** the web app is built and
   opened, **Then** all requests go to that address and no page contains a hard-coded address.
2. **Given** a server installation restricted to runtime packages, **When** it is started,
   **Then** it starts successfully and answers the health check.
3. **Given** the six existing modules, **When** their structure is reviewed, **Then** each has
   the request-handling, business-rule, data-access and input-checking layers, and no data-access
   call exists outside the data-access layer.
4. **Given** any existing write endpoint, **When** it receives a malformed body, **Then** the
   input-checking layer rejects it before any business rule runs.

---

### Edge Cases

- **Pre-existing databases**: an environment whose structure was created by the old direct-sync
  method must be adoptable without recreation or data loss (baseline is recorded as "already
  applied").
- **Drifted databases**: if an existing database differs from the recorded baseline (e.g. a
  column added by hand), the setup must stop and report the difference rather than silently
  proceed.
- **Unexpected status values**: if any existing row holds a status/gender/blood-type/referral
  value outside the spec's allowed set (e.g. `"Male"` instead of `"male"`), the typed-value
  conversion must stop and list the offending rows instead of discarding or guessing them.
- **Bootstrapping the first organisation**: with organisation creation now requiring sign-in,
  first-run setup must still be possible through the documented seeding step, which does not go
  through the public interface.
- **Multiple validation errors at once**: the response must list every failing field, not just
  the first.
- **Missing translation at runtime**: if a key is somehow missing in the active language, the
  interface falls back to English rather than showing the raw key — but the parity check must
  catch the omission before release.
- **Production error handling**: unexpected failures in production return a generic localised
  message; in development they may include diagnostic details.
- **Test isolation**: tests must fail fast with a clear message if the test database is not
  reachable, and must never fall back to the development database.
- **Concurrent test runs**: two developers running tests on the same machine must not corrupt
  each other's results (each run starts from a known-clean test database).

## Requirements *(mandatory)*

### Functional Requirements

**Database structure history**

- **FR-001**: The system MUST keep a versioned, human-reviewable history of every database
  structure change, committed alongside the code.
- **FR-002**: A fresh environment MUST be brought to the current structure solely by replaying
  that history through a documented command.
- **FR-003**: An existing environment created before this feature MUST be adoptable by marking
  the baseline as applied, without recreating tables or losing data.
- **FR-004**: The "direct structure sync" shortcut MUST be removed from the project's documented
  commands, and the documented setup MUST use the history-based workflow.
- **FR-005**: The baseline MUST reflect the current structure exactly; it MUST NOT add, rename or
  remove business entities (those changes belong to later features).
- **FR-005a**: A second recorded change, applied after the baseline, MUST convert the seven
  free-text status/type columns owned by the six existing modules — `Organization.status`,
  `Branch.status`, `User.status`, `Patient.status`, `Patient.gender`, `Patient.blood_type`,
  `Patient.referral_source` — into typed value sets whose allowed values are exactly those listed
  in the MVP spec (§5, §6, §7). Existing rows MUST be carried over unchanged; the change MUST stop
  and report any row whose current value is outside the allowed set. Columns of `Room`, `Service`
  and `Appointment` MUST NOT be converted in this feature.

**Uniform API responses and access control**

- **FR-006**: Every response from every endpoint — success, validation failure, authentication
  failure, authorisation failure, not-found and unexpected error — MUST use the single standard
  response envelope.
- **FR-007**: Validation failures MUST report every offending field with a message localised to
  the caller's requested language.
- **FR-008**: Authentication and authorisation failures MUST carry a localised message and the
  appropriate status.
- **FR-009**: Unexpected failures MUST never expose internal diagnostic details when the system
  runs in production mode.
- **FR-010**: Creating an organisation MUST require an authenticated caller and, until
  role-based permissions exist (feature 002), MUST then refuse every caller with the standard
  "forbidden" answer; organisations are created only through the seed/bootstrap step. The only
  endpoints reachable without credentials are sign-in, token refresh, forgot-password,
  reset-password and the health check.
  > **Amended 2026-11-06 (DOC-02):** the five-route list and SC-003's "documented five exceptions" describe 001 only; the current public allow-list is the `PUBLIC` array in `server/tests/architecture/auth-matrix.test.ts:14-47` (see the amendment in `contracts/api-envelope.md`).
- **FR-011**: Every endpoint that creates or modifies data MUST validate its input before any
  business rule executes, in all six existing modules.

**Internal structure**

- **FR-012**: Each existing server module (authentication, organisations, branches, users,
  roles, patients) MUST separate request handling, business rules, data access and input
  checking into distinct, consistently named units.
- **FR-013**: Data-access operations MUST occur only in the designated data-access unit of each
  module.
- **FR-014**: Packages required at runtime MUST be declared as runtime dependencies so that a
  production-only installation starts successfully.

**Frontend configuration and consistency**

- **FR-015**: The web application MUST obtain the backend address from a single configuration
  value; no page MAY contain a hard-coded backend address.
- **FR-016**: All requests from the web application MUST go through one shared client that
  applies the language header, the credentials header and the standard envelope handling.
- **FR-017**: All text fields, drop-downs and buttons in page and layout components MUST be the
  shared design-system controls; a drop-down control MUST be added to the design system.
- **FR-017a**: The shared text-field and drop-down controls MUST be able to display a
  field-specific error message beneath the control. When the server rejects a form, the web app
  MUST map each reported field to its control's message and MUST show a short summary banner at
  the top of the form; fields without errors MUST show no message.
- **FR-018**: The application's error-recovery screen MUST be localised and use the shared
  button control.

**Localisation completeness**

- **FR-019**: Every translation key present in the English catalogue MUST be present in the
  Arabic catalogue and vice-versa, for both the web application and the server.
- **FR-020**: Server-side validation messages MUST be translation keys resolved in the caller's
  language, not fixed English text.
- **FR-021**: An automated check MUST fail when the two catalogues diverge.

**Automated verification**

- **FR-022**: The server workspace MUST provide a single command that runs all automated checks
  against an isolated test database and MUST include at least one check per existing module.
- **FR-023**: The client workspace MUST provide a single command that runs all automated checks
  and MUST include at least one check for the shared controls and one for the sign-in screen.
- **FR-024**: Automated checks MUST never read from or write to the development database.
- **FR-025**: All existing user-visible behaviour (sign-in, patient registration/search/edit,
  organisation and user administration) MUST remain unchanged and MUST be covered by at least
  one automated regression check each.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new environment reaches the current database structure from the recorded history
  in under 5 minutes with zero manual structure edits, and an audit of the result shows 100%
  match with the reference structure.
- **SC-002**: 100% of existing endpoints, exercised in the four modes (valid, invalid input, no
  credentials, expired credentials), return the standard envelope — verified automatically.
- **SC-003**: 0 endpoints outside the documented five exceptions accept requests without
  credentials.
- **SC-004**: One test command per workspace passes on a clean checkout; the server run covers
  6 of 6 existing modules; the combined local run completes in under 3 minutes.
- **SC-005**: 100% key parity between English and Arabic catalogues (web and server), enforced by
  an automated check; a manual walk-through of the existing screens in Arabic finds 0 English
  strings, including validation and error-screen text.
- **SC-006**: 0 hand-built form controls or buttons remain in page and layout components,
  verified by an automated scan.
- **SC-007**: The web application can be pointed at a different backend host by changing one
  configuration value and rebuilding — no source change.
- **SC-008**: A runtime-only server installation starts and answers the health check on first
  attempt.
- **SC-009**: 100% of existing user flows behave as before — every regression check passes and
  a manual smoke of sign-in, patient registration/search/edit and admin screens finds no change.
- **SC-010**: The seven converted status/type columns reject every value outside their allowed
  set — verified by an automated check per column — and 100% of pre-existing rows retain their
  original value after conversion.

## Assumptions

- **Stack and tools are fixed by the constitution** (Technology Constraints): this specification
  intentionally describes outcomes; the technical plan selects concrete mechanisms within those
  constraints.
- **Existing development databases are adopted, not rebuilt**: the baseline is marked as applied
  on environments created with the old direct-sync method; no clinic or test data is lost.
- **First-run bootstrapping uses the seeding step**: the initial organisation, branch and
  administrator continue to be created by the documented seed script, so requiring sign-in for
  organisation creation does not block a new installation.
- **The isolated test database** is a separate database on the same local database service
  provided by the project's local infrastructure definition; it is created and reset by the test
  command.
- **Unused English translation groups are kept and mirrored**, not deleted: the `appointments`,
  `users`, `roles` and `settings` groups will be consumed by upcoming features.
- **Only one new design-system control (drop-down) is required** by the existing screens; other
  primitives (modal, table, badge, date picker) are added by the features that first need them.
- **Scope boundaries — explicitly out of scope** (handled by later backlog features):
  role–permission tables and real authorisation checks (002); persisted audit log (003); refresh
  tokens, lockout, password reset flows (004); rooms/working hours/holidays and the typed values
  of `Room.type`/`Room.status` (005); appointment typed values (006); service typed values (012);
  patient timeline, duplicate detection and sequence-safe patient numbering (007); any new
  business entity or endpoint.
- **No user-visible behaviour changes** beyond: localised validation/error messages shown inline
  per field with a summary banner, the redesigned drop-down control, and organisation creation
  being disabled through the API until
  feature 002 (the admin organisation screen edits the existing organisation only).
