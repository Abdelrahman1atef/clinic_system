# Feature Specification: Platform Core

**Feature Branch**: `027-platform-core`

**Created**: 2026-10-12

**Status**: Draft

**Input**: User description: "Platform core — tenancy hardening, platform operator realm and read-only operator console — implements MVP Spec §25 Platform (SaaS) Administration (amendment v1.22, part 1) and amends §5, §6, §13 rule 21, §17, §19, §20, §23 and App. B; covers phases.md Phase 7 "Tenant isolation hardening", "Platform admin realm", "Tenants console", "Tenant lifecycle" (enforcement + suspend/reactivate), "Usage metering", "Support tools", "Platform health", "Per-tenant messaging channels" and "Separate front-end apps and shared kit". [...] Two-tenant isolation tests for every tenant route touched; realm-separation and lifecycle tests; every string in English and Arabic; console follows the same design system, API envelope and click discipline." (Full prompt in `specs/README.md` § 027.)

**Source**: `docs/saas-docs/` (owner's SaaS roadmap, 2026-10-08), milestone **M2 Multi-tenant core**: "two tenants in
production without collision or cross-reads; operator console read-only; platform audit live". After 026 one clinic
can run in production, but the system cannot yet host a second clinic safely or be operated as a service:

- some tenant data look-ups accept the organisation as an optional argument, so isolation depends on every caller
  remembering it;
- a clinic can change its own `status` and `subscription_plan`, a `suspended` organisation is not stopped anywhere, and
  any clinic Owner can create a new, orphan organisation;
- WhatsApp, SMS and e-mail credentials and sender identities are global, so every clinic would message patients from the
  same identity, and the WhatsApp webhook cannot tell clinics apart;
- there is no operator identity at all: the seeded `admin@clinic.com` is only one clinic's Owner, so seeing the clinics,
  helping a locked-out Owner or checking the job queues needs direct database access.

This feature closes those gaps (roadmap milestone M2, decision-register items D1, D2, D16, D6 in part) and splits the
front-ends so the operator console is its own application.

**Spec sections implemented** (MVP spec amendment **v1.22**, written before planning — constitution I):
- **§25 Platform (SaaS) Administration (new, part 1)**: platform realm and roles, tenant lifecycle and its enforcement,
  tenant provisioning, the operator console (overview, tenants, health and queues, support tools, platform admins),
  usage metering, the platform audit log, per-tenant messaging channels. Subsections for plans, limits, entitlements,
  the specialty registry, leads, impersonation and announcements are reserved for feature 028.
- **§5 Organization**: `type`, `slug`, `country`; the status set grows to *trialing / active / past_due / suspended /
  cancelled* and becomes platform-owned with `subscription_plan`; organisation creation moves to the platform.
- **§6 Users, Roles, Permissions, Auth**: a second, separate authentication realm for platform administrators with a
  mandatory second factor; a tenant's sign-in and refresh check the organisation's status.
- **§13 Communication rule 21**: channel credentials and sender identities per organisation; incoming WhatsApp events
  routed to the right organisation.
- **§17 Audit**: `audit_logs.impersonator_id` (nullable, filled by 028); the immutable platform audit log.
- **§19 Database**: the new tables and indexes. **§20 Permission matrix**: the platform matrix (separate from the
  tenant matrix). **§23 Out of scope**: multi-tenancy and platform administration move into scope (departments and
  hospital modules stay out). **App. B**: new environment variables.

**phases.md items covered** (new **Phase 7 — SaaS Platform**): Tenant isolation hardening · Platform admin realm ·
Tenants console · Tenant lifecycle (enforcement, suspend / reactivate / cancel) · Usage metering · Support tools ·
Platform health · Per-tenant messaging channels · Separate front-end apps and shared kit. "Per-organisation numbering"
is already done (`bugfix/tenant-isolation`).

**Constitution amendment (1.3.0, MINOR)** — written with the MVP amendment, before planning: a second authentication
realm and the `/api/v1/platform/*` route family; root npm workspaces with `packages/*`, the `admin/` application (and
`landing/` for 029) in Technology Constraints; architecture checks extended to the new workspaces.

**Builds on**: 003 RBAC (grants resolved per request, matrix replay tests); 004 immutable audit log and its trigger;
005 / 026 sessions (rotating refresh tokens in Redis, `HttpOnly` cookie scoped to the auth path, revocation, lockout,
reset links); 012 / 026 storage port (organisation-prefixed keys); 023 channel drivers, signed WhatsApp webhook, send
worker; 024 CSV export with the formula guard; 025 caches and dashboard tiles; 026 bootstrap CLI, health / readiness,
rate limits, same-site request check, structured logs, CI and the deploy topology; `bugfix/tenant-isolation`
(organisation-scoped branch overrides, per-organisation numbering).

**Out of scope**:
- **Feature 028**: plans, limits and their enforcement, the module registry and entitlements, feature flags, trials and
  trial extension, organisation specialties and the specialty / body-region registry, leads, specialty and demo
  requests, demand and funnel views, impersonation sessions (only the audit column is added now), announcements,
  multi-factor sign-in for clinic staff.
- **Feature 029+**: the public site (`landing/`), self-service sign-up, staff invitations, subscription billing and
  dunning, whole-tenant export and deletion, tenant subdomains and custom domains, identity memberships, a second
  specialty.
- Database row-level security (decision D1: later), dedicated databases per tenant, separate worker containers.
- Any change to clinical, billing, messaging content or reporting behaviour beyond the organisation-status checks.

## Clarifications

*(Filled by `/speckit-clarify`. The owner asked for every open decision to be put to them one by one there; until then
the items under "Proposed defaults" below are proposals, not decisions.)*

## Owner decisions already taken (2026-10-12)

- **O1 — Separate front-end applications.** The operator console is its own application in a new top-level `admin/`
  folder on its own address (`admin.<domain>`), not a section of the clinic app. The public site will be another
  application, `landing/` (feature 029). `client/` stays where it is.
- **O2 — One shared design system.** The kit components, design tokens and the Cairo font move into one shared package
  used by `client/` and `admin/` (and later `landing/`), so the three applications cannot drift apart. The clinic app
  must look and behave exactly as before the move.
- **O3 — The public site will use a static-first framework with interactive islands** (feature 029; recorded now so the
  constitution amendment covers it once).
- **O4 — Split of the roadmap's 027.** Tenancy, the platform realm and a read-only console with lifecycle actions and
  support tools ship here (milestone M2); commerce, registry, growth, impersonation and announcements ship in 028.

## Proposed defaults — to confirm in `/speckit-clarify`

Each takes the recommendation of `docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md` §6 unless noted.

- **P1 (D1) — Tenancy model.** Shared database and schema with application-level isolation, now made structural:
  required organisation arguments, ownership checks on every client-supplied id, architecture tests, a two-tenant suite.
  Row-level security later.
- **P2 (D16) — What a status allows.** *trialing / active*: everything. *past_due*: everything plus a banner for the
  Owner. *suspended*: staff can sign in and read and export, nothing can be changed, no automatic or manual message
  leaves, background jobs skip the clinic; a banner explains. *cancelled*: only Owners can sign in, to read and export;
  everyone else is refused with a bilingual reason.
- **P3 (D6 in part) — Messaging identity.** A clinic sends from its own channel credentials once the operator has entered
  and verified them. The platform's own (shared) identity is used for a clinic only when the operator switches that
  clinic to "platform default"; nothing ever falls back to the shared identity silently.
- **P4 — Who enters channel credentials.** The operator, in the console (verification, provider onboarding and the
  secrets stay on the operator's side). The clinic Owner sees each channel's status (connected / not connected / error,
  sender name) on the existing communication settings page, read-only.
- **P5 — Operator second factor.** Time-based one-time codes from an authenticator app, mandatory for every operator,
  set up at first sign-in, with ten single-use recovery codes. Resetting an operator's second factor needs a second
  platform owner; when only one platform owner exists, the reset is done with the one-off server command.
- **P6 — Where the console can be reached from.** A configured list of allowed addresses, checked by the console's web
  server and again by the API for every platform request; required in production (the server refuses to start without
  it), optional in development.
- **P7 — Credential encryption key.** One encryption key supplied as a secret in the environment, with a key identifier
  stored next to each encrypted value so the key can be rotated without downtime. A managed key service can replace it
  later without changing the stored format.
- **P8 — First operator.** Created by a one-off server command (like 026's first-Owner bootstrap), which refuses a weak
  password and refuses to run when a platform owner already exists.
- **P9 — Cancel in this feature.** The operator can *cancel* a clinic (platform owner only, with re-authentication);
  scheduling its export and deletion is feature 031. A cancelled clinic can be reactivated by a platform owner.
- **P10 (D3, owner and counsel) — Hosting region.** Not decided by this feature; the go-live checklist keeps blocking a
  second real tenant until it is recorded.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every clinic's data stays its own (Priority: P1)

Two clinics share one system. A user of clinic B who learns an identifier from clinic A — a branch, room, provider,
service, insurer, patient or any record — gets "not found" for it everywhere, and no list, search, export, sweep or
background job ever reads or changes a row of clinic A on clinic B's behalf. This is guaranteed by construction, not by
each screen remembering to check: every look-up of clinic data takes the organisation as a required input, and an
automated check fails the build when one does not.

**Why this priority**: one cross-clinic leak of health data is an existential event (SECURITY_AND_COMPLIANCE §1). No
second clinic may share the system until this holds.

**Independent Test**: create two organisations with data; replay every clinic route touched by this feature with
clinic B's session and clinic A's identifiers in the path, query and body; every answer is "not found" or an empty list
and no row of clinic A changes. Add an optional organisation argument to any clinic-data look-up and see the automated
check fail.

**Acceptance Scenarios**:

1. **Given** clinic A's branch, room, provider, service and insurer identifiers, **When** a clinic B user sends any of
   them as a filter or in a request body, **Then** the answer is "not found" in the user's language and nothing of
   clinic A is returned or changed.
2. **Given** the data look-ups of patients, branches, roles, users and billing, **When** the build runs, **Then** an
   automated check confirms each takes the organisation as a required argument and fails on any optional one.
3. **Given** a background job (reminders, overdue invoices, campaigns, waitlist expiry, usage), **When** it runs,
   **Then** it processes organisations one at a time and every read and write inside it is limited to that organisation.

---

### User Story 2 - The operator decides whether a clinic can work (Priority: P1)

Each clinic has a status the platform owns: *trialing*, *active*, *past due*, *suspended* or *cancelled*. The clinic
can no longer change its own status or plan, and only the operator can create organisations. When the operator suspends
a clinic, its staff can still sign in, read and export but cannot change anything, no message leaves on its behalf and
its background jobs stop; a banner explains why. When the operator reactivates it, everything works again at once. A
cancelled clinic is closed to everyone but its Owners, who can still read and export.

**Why this priority**: without enforced statuses the platform cannot stop a clinic that stopped paying, breaches the
terms or asks to leave, and a clinic could un-suspend itself (CURRENT_STATE F6, F7).

**Independent Test**: suspend a clinic while one of its users is signed in; within a minute every change that user
tries is refused with a bilingual reason, reads and exports still work, no reminder or campaign message is created for
it on the next scheduled run; reactivate and the same change succeeds.

**Acceptance Scenarios**:

1. **Given** a clinic Owner, **When** they update their organisation including `status` or `subscription_plan`,
   **Then** those fields are ignored or refused and stay unchanged; **When** they try to create an organisation,
   **Then** the request is refused.
2. **Given** a suspended clinic, **When** any of its users signs in, refreshes a session or opens any screen, **Then**
   they can read and export, see a banner "This clinic's account is suspended — contact support", and every change
   (create, update, delete, send, upload, status change) is refused with a bilingual reason.
3. **Given** a suspended clinic with reminders, overdue checks and a running campaign, **When** the scheduled jobs run,
   **Then** they skip the clinic and no message is created or sent for it; incoming opt-out replies are still honoured.
4. **Given** a cancelled clinic, **When** a non-Owner signs in, **Then** sign-in is refused with a bilingual reason;
   **When** an Owner signs in, **Then** they can read and export only.
5. **Given** a clinic whose status changed, **When** one minute has passed, **Then** every signed-in session of that
   clinic follows the new status without signing in again.
6. **Given** a *past due* clinic, **When** its Owner signs in, **Then** everything works and the Owner sees a banner
   asking to settle the account.

---

### User Story 3 - Each clinic messages patients from its own identity (Priority: P1)

Each clinic sends WhatsApp, SMS and e-mail from its own business identity. The operator enters the clinic's channel
credentials in the console, verifies them, and can switch a clinic to the platform's default identity or disable a
channel. Credentials are stored encrypted and are never shown again in full, logged or exported. Delivery receipts and
patient replies arriving from WhatsApp are matched to the right clinic before anything else, so one clinic can never
see or change another's messages.

**Why this priority**: today every clinic would message patients from one shared identity, a spam and phishing risk and
a blocker for selling WhatsApp (CURRENT_STATE F8, threat T5); a second clinic cannot go live without it.

**Independent Test**: configure clinic A with its own WhatsApp sender and clinic B with the platform default; send a
reminder from each and see each leave from the configured identity; post a delivery receipt for clinic A's sender and
see only clinic A's message updated; read every channel API answer and log line and find no secret.

**Acceptance Scenarios**:

1. **Given** clinic A with its own verified WhatsApp credentials, **When** it sends a message, **Then** the message
   leaves through clinic A's sender; **Given** clinic B with no credentials and no platform default switched on,
   **When** it sends a message, **Then** the message is recorded as not sent with a bilingual "channel not connected"
   reason — never through another identity.
2. **Given** an incoming WhatsApp event, **When** it arrives, **Then** it is matched to the clinic that owns the sending
   number first and only then to a message of that clinic; an event for an unknown number is rejected and logged.
3. **Given** stored credentials, **When** any operator or clinic screen, API answer, export or log line is produced,
   **Then** at most a masked hint (for example the last four characters) is shown and the secret itself never appears.
4. **Given** an SMS provider address entered for a clinic, **When** it points to a private, local or non-HTTPS address,
   **Then** it is refused when saved and again when a message is sent.
5. **Given** a clinic Owner, **When** they open communication settings, **Then** they see each channel's status and
   sender name but cannot see or change the credentials.

---

### User Story 4 - The operator signs in to a separate, protected console (Priority: P1)

Platform administrators are not clinic users. They sign in at the console's own address with a password and a code
from an authenticator app, from an allowed network only. Each has one of four roles — platform owner, support, finance,
viewer — that decides what they can see and do. Destructive actions ask for the second factor again. A clinic session
never opens the console and a console session never opens a clinic's data. The first platform owner is created by a
one-off server command; platform owners then add, change and deactivate the other operators in the console.

**Why this priority**: every other console story needs a trustworthy operator identity; a compromised operator is the
most damaging actor in the threat model (T10).

**Independent Test**: create the first platform owner with the command; sign in at the console with password and code;
add a support operator who must set up their second factor at first sign-in; call a console route with a clinic session
and a clinic route with a console session — both are refused; suspend a clinic and see the second factor asked again.

**Acceptance Scenarios**:

1. **Given** no platform owner exists, **When** the server command runs with an e-mail and a strong password, **Then**
   the first platform owner is created; **When** it runs again, **Then** it refuses.
2. **Given** an operator with a correct password, **When** they sign in, **Then** they must enter a valid code (or a
   recovery code, which then stops working) before any console data is shown; a new operator must first set up the
   authenticator and save their recovery codes.
3. **Given** a request from an address outside the allowed list, **When** it reaches the console or a platform route,
   **Then** it is refused.
4. **Given** a clinic session, **When** it calls any platform route, **Then** it is refused; **Given** a console
   session, **When** it calls any clinic route, **Then** it is refused.
5. **Given** an operator of each role, **When** they call every platform route, **Then** the answers match the platform
   permission matrix exactly (replayed by tests), and the screens hide what the role cannot do.
6. **Given** a suspend, reactivate, cancel, platform-admin change or credential change, **When** the operator confirms
   it, **Then** they are asked for a fresh code unless they gave one in the last few minutes.
7. **Given** the last active platform owner, **When** anyone tries to deactivate them or remove their role, **Then** it
   is refused.

---

### User Story 5 - The operator sees every clinic without touching the database (Priority: P1)

After sign-in the operator sees an overview — clinics by status, clinics created in the last 7 and 30 days, messages
sent today by channel, job queue health, errors in the last hour — with each tile opening the filtered list. The
clinics list shows name in both languages, type, country, status, branches, active users in the last 30 days, patients,
messages this month, storage, created and last activity, with search, filters and an audited CSV export. A clinic's
page shows its profile, status history, staff counts by role and staff metadata (names, e-mails, roles, last sign-in,
locked) — never patient data — its branches, its channels, its usage and the operator actions taken on it.

**Why this priority**: the operator must be able to answer "who are our clinics and are they healthy" without database
access before a second clinic goes live (M2 exit).

**Independent Test**: with two seeded clinics, sign in as a viewer; open the overview, the list and each clinic page;
every number matches the database; scan every console answer for patient fields (names, national ids, phones,
clinical text) and find none.

**Acceptance Scenarios**:

1. **Given** clinics in several statuses, **When** the operator opens the overview, **Then** each tile shows the right
   count and opens the clinics list already filtered.
2. **Given** the clinics list, **When** the operator searches by name (Arabic or English), slug or Owner e-mail and
   filters by status, type or country, **Then** the matching clinics are listed with the columns above.
3. **Given** the clinics list, **When** the operator exports it, **Then** a CSV with the visible columns downloads and
   the export is recorded in the platform audit log.
4. **Given** a clinic's page, **When** any tab is opened, **Then** it shows counts and metadata only — no patient record,
   clinical text, document or message content.

---

### User Story 6 - The operator opens a clinic and changes its status (Priority: P2)

A sales-led clinic is created from the console: the operator enters the organisation (names in both languages, type,
country, slug, currency, time zone), its main branch and the Owner's name and e-mail. The same provisioning used by the
seed and at server start creates everything a new clinic needs — roles, the clinical catalogue, message templates and
automations, the service catalogue and billing defaults — and the Owner receives a set-password link by e-mail. From a
clinic's page the operator suspends, reactivates or cancels it, always with a reason.

**Why this priority**: the operator needs a safe way to bring the second clinic on board; clinic creation leaves the
tenant side (F7).

**Independent Test**: create a clinic from the console; the Owner receives the link, sets a password, signs in and
finds roles, catalogue, templates and services in place; suspend it with a reason and see the status, the reason and
the operator on its status history.

**Acceptance Scenarios**:

1. **Given** the creation form, **When** the operator submits valid data, **Then** the organisation, main branch,
   Owner, roles, catalogue, templates, automations, services and billing defaults exist and the Owner gets a
   set-password link in the organisation's language; a slug or Owner e-mail already in use is refused.
2. **Given** a clinic's page, **When** the operator suspends, reactivates or cancels it, **Then** a reason is required,
   the change takes effect as in User Story 2, and it appears on the clinic's status history and the platform audit log.
3. **Given** the seed and server start-up, **When** they provision organisations, **Then** they use the same
   provisioning as the console, so a console-created clinic and a seeded one have the same defaults.

---

### User Story 7 - Support helps a clinic without seeing its patients (Priority: P2)

A clinic calls because its Owner is locked out or forgot their password, or a staff member left with a session open.
Support finds the staff member by e-mail across clinics (metadata only), sends the existing password-reset link — the
console never sets or sees a password — unlocks the account, or signs the person out of every device.

**Why this priority**: these are the most common first-week support requests and today they need database access.

**Independent Test**: lock a clinic user with five failed sign-ins; from the console unlock them and send a reset
link; the user resets and signs in; revoke their sessions and see every open tab signed out.

**Acceptance Scenarios**:

1. **Given** an e-mail, **When** support searches, **Then** matching staff are listed with their clinic, roles, status,
   last sign-in and whether they are locked — nothing else.
2. **Given** a staff member, **When** support sends a reset link, unlocks or revokes sessions, **Then** the action uses
   the clinic's existing reset, lockout and session rules, the person is notified as the clinic app would notify them,
   and the action is recorded in both the platform audit log and the clinic's audit log.

---

### User Story 8 - The operator knows how much each clinic uses (Priority: P2)

Once a day the platform records, per clinic: users, active users, providers, branches, patients, appointments, messages
sent per channel, documents and storage used. The clinic's page shows these over time and the overview and list use
the latest values. (Limits against these numbers come with plans in 028.)

**Why this priority**: usage is the basis for plans, limits and pricing (028, 030) and for spotting abuse; history only
exists from the day recording starts.

**Independent Test**: run the daily recording twice for the same day and see one row per clinic with correct counts;
upload a document and see storage grow on the next run.

**Acceptance Scenarios**:

1. **Given** the daily run, **When** it completes, **Then** each clinic has exactly one usage row for that day, even if
   the run is repeated.
2. **Given** a clinic's page, **When** the usage tab opens, **Then** each metric shows its daily values for a chosen
   period.

---

### User Story 9 - The operator sees the platform's health (Priority: P2)

A health page shows whether the API, database, cache and file storage are up, each background queue's waiting, active,
delayed and failed jobs, recent webhook errors and failed messages per clinic. Support and owners can retry a queue's
failed jobs.

**Why this priority**: the pilot runbook's incident response needs this view; today it needs server access.

**Independent Test**: make a send fail, open the health page, see the failure counted under the right clinic, retry
it and see the counter drop.

**Acceptance Scenarios**:

1. **Given** a dependency is down, **When** the operator opens the health page, **Then** it is shown as failing.
2. **Given** failed jobs in a queue, **When** support retries them, **Then** they are queued again and the retry is
   recorded in the platform audit log.

---

### User Story 10 - Every operator action leaves a trace (Priority: P1)

Every console request — reads included — is recorded in a platform audit log that no one can change or delete: who,
with which role, what, on which clinic and record, with which reason, from which address and browser, and what changed.
Owners and support can search it; owners can export it (and the export is itself recorded). Clinic audit entries can
carry the operator who acted for the clinic, ready for 028's support sessions.

**Why this priority**: the operator has power over every clinic; accountability is the counterweight (principles 3 and
4 of SUPER_ADMIN_SPEC §1).

**Independent Test**: perform a read, a support action and a suspend; find all three with actor, role, clinic, reason,
address and changes; try to change or delete an entry directly in the database and see it refused.

**Acceptance Scenarios**:

1. **Given** any platform request, **When** it completes (successfully or not), **Then** one platform audit entry exists
   for it.
2. **Given** a platform audit entry, **When** anyone tries to change or delete it, **Then** the database refuses.
3. **Given** the platform audit page, **When** an owner filters by operator, clinic, action and date and exports,
   **Then** the matching entries download and the export is recorded.

---

### User Story 11 - One design system for every application (Priority: P1)

The clinic app's kit components, design tokens and font live in one shared package that the clinic app and the console
both use. Nothing changes for clinic users: every screen looks and behaves as before, in both languages. The console
uses the same components, colours, type, right-to-left behaviour and bilingual rules, and the same automated design
checks apply to it.

**Why this priority**: it is the foundation the console screens are built on (O1, O2); doing it first prevents a second,
drifting copy of the kit.

**Independent Test**: after the move, run the clinic app's full test suite, design checks and bundle budget — all pass
unchanged; render a console screen in Arabic and see the same components and tokens; add a hard-coded colour to the
console and see the design check fail.

**Acceptance Scenarios**:

1. **Given** the shared package, **When** the clinic app is built and tested, **Then** every existing test passes and
   the first download stays within the 026 budget.
2. **Given** the console, **When** a screen is built, **Then** it uses only the shared kit and tokens, and the design,
   translation-parity and network-client checks of the clinic app also run on the console.

---

### Edge Cases

- A clinic is suspended while a user has a form half-filled: the save is refused with the bilingual reason and the
  form keeps its values.
- A session started before a status change: it follows the new status within one minute, without signing out.
- A background job is part-way through a clinic when it is suspended: messages already handed to a provider are not
  recalled; nothing new is created after the job notices the status.
- A suspended clinic receives a WhatsApp delivery receipt or an opt-out reply: receipts are recorded and opt-outs are
  honoured (they change nothing the clinic did and protect the patient); nothing is sent.
- Exports that are sent as requests that change nothing (for example the cohort export) remain allowed for a suspended
  clinic and for a cancelled clinic's Owner; everything else that is not a read is refused.
- Two clinics claim the same WhatsApp phone number id: the second save is refused.
- Stored credentials cannot be decrypted (wrong or rotated key): the channel shows "error", messages are recorded as not
  sent with a reason, the health page lists it — nothing falls back to another identity.
- The encryption key or the allowed-address list is missing in production: the server refuses to start with a clear
  message.
- An operator loses their authenticator: they use a recovery code; with none left, a second platform owner resets the
  factor (or the server command when only one owner exists).
- A platform administrator's e-mail equals a clinic user's e-mail: allowed — the realms are separate.
- The last platform owner tries to deactivate themselves or change their own role: refused.
- The operator creates a clinic whose slug or Owner e-mail already exists: refused before anything is created; a failure
  half-way leaves nothing behind.
- The daily usage run fails or is late: the next run fills the missing day for every clinic; a rerun never duplicates.
- A clinic has no activity yet: its list row shows zeros, not blanks; "last activity" shows "never".
- The console is opened in a browser without the clinic app's session: nothing of the clinic app is reachable from it,
  and vice versa (different addresses, different cookies).
- CSV exports from the console contain names that start with `=`, `+`, `-` or `@`: they are neutralised (024 rule).

## Requirements *(mandatory)*

### Functional Requirements

**Tenant isolation (US1)**

- **FR-001**: Every data look-up and change of clinic-owned data MUST take the organisation as a required input; an
  automated build check MUST fail on any optional organisation input in clinic data access.
- **FR-002**: Every client-supplied identifier of a branch, room, provider, service, insurer, patient or other
  clinic-owned record MUST be resolved together with the caller's organisation before use, in reads and in writes
  (sweeps, expiries, bulk updates); a foreign identifier MUST answer "not found" without revealing that it exists.
- **FR-003**: Background jobs MUST iterate organisations explicitly and pass the organisation to every read and write;
  they MUST skip organisations whose status forbids the job (FR-008).
- **FR-004**: A two-organisation test suite MUST cover every clinic route touched by this feature (identifier in path,
  query and body) and every background job, proving no cross-organisation read or write.

**Tenant lifecycle (US2, US6)**

- **FR-005**: An organisation MUST have one of the statuses *trialing, active, past_due, suspended, cancelled*; existing
  organisations MUST become *active*. Each status change MUST record the previous and new status, the reason, the
  operator and the time, and MUST be visible on the clinic's status history.
- **FR-006**: Only platform administrators MUST be able to change an organisation's status or plan; the clinic's own
  organisation update MUST NOT change them, and creating an organisation MUST be possible only from the platform.
- **FR-007**: The organisation's status MUST be checked at sign-in, at session refresh and on every clinic request; a
  change MUST reach every open session of the clinic within 60 seconds.
- **FR-008**: The status MUST allow: *trialing, active* — everything; *past_due* — everything, with a banner for Owners;
  *suspended* — sign-in, reads and exports, a banner for everyone, every other change refused, no message created or
  sent, background jobs skipped except processing incoming receipts and opt-outs; *cancelled* — sign-in and reads and
  exports for Owners only, everyone else refused at sign-in. Refusals MUST carry a bilingual reason. (Final semantics:
  P2 in clarify.)
- **FR-009**: The operator MUST be able to suspend, reactivate (to *active*) and cancel a clinic from its page, each
  with a required reason and a fresh second-factor confirmation; cancel and reactivating a cancelled clinic MUST be
  platform-owner only.
- **FR-010**: The operator MUST be able to create a clinic with its organisation details, main branch and Owner; one
  provisioning routine MUST create the organisation, main branch, Owner, system roles, clinical catalogue, message
  templates and automations, service catalogue and billing defaults, and MUST be the same routine used by the seed and
  by start-up provisioning. Creation MUST be all-or-nothing, and the Owner MUST receive a set-password link (the
  existing reset-link flow) in the organisation's language.
- **FR-011**: An organisation MUST gain a `type` (dental clinic, clinic, medical center, hospital, group — dental clinic
  by default), a unique URL-safe `slug` and a `country`, filled for existing organisations by the migration.

**Per-tenant messaging channels (US3)**

- **FR-012**: Each organisation MUST have, per channel (WhatsApp, SMS, e-mail), a setting holding the provider, sender
  identity, encrypted credentials, status (*not connected, connected, error, disabled, platform default*), the time it
  was verified and the last error.
- **FR-013**: Messages MUST be sent with the organisation's own verified channel or, only when the operator switched the
  organisation to it, the platform default identity; otherwise the message MUST be recorded as not sent with a bilingual
  reason. Nothing MUST fall back to another identity silently.
- **FR-014**: Credentials MUST be encrypted at rest with a key identifier stored for rotation, MUST never be returned in
  full by any answer, log, error report or export (a masked hint at most), and MUST be write-only in the console.
- **FR-015**: The operator MUST be able to enter, verify (a test call to the provider), disable and switch a channel to
  the platform default; the clinic Owner MUST see each channel's status and sender name, read-only. (Who edits: P4 in
  clarify.)
- **FR-016**: Incoming WhatsApp events MUST be resolved to the organisation owning the receiving phone number id, and
  verified with that organisation's signing secret, before any message is matched; unknown numbers MUST be rejected and
  logged; a phone number id MUST belong to at most one organisation.
- **FR-017**: Any outbound address an operator or clinic can configure MUST use HTTPS, MUST be refused when it resolves
  to a private, loopback, link-local or metadata address (checked when saved and when connecting), MUST NOT follow
  redirects, and MUST use short time-outs and a response size cap.
- **FR-018**: E-mail to patients MUST carry the clinic's display name and reply-to address; the sending address stays on
  the platform's verified domain.
- **FR-019**: The message send queue MUST share its rate fairly between organisations so one clinic's campaign cannot
  delay another clinic's reminders.

**Platform realm (US4)**

- **FR-020**: Platform administrators MUST be stored outside every organisation, with their own credentials, sessions,
  signing secret and token audience; a clinic session MUST be refused on every platform route and a platform session on
  every clinic route.
- **FR-021**: Platform sign-in MUST require a password and a valid second-factor code (or a single-use recovery code);
  a new administrator MUST set up the second factor and receive recovery codes before anything else. (Factor type: P5.)
- **FR-022**: Platform sessions MUST be short-lived (access 10 minutes, refresh 8 hours unless clarified), carried as on
  the clinic side (refresh in an `HttpOnly` cookie scoped to the platform auth path on the console's address, access
  token in memory), revocable, with sign-in rate limits and lockout as on the clinic side.
- **FR-023**: Platform requests MUST come from an allowed address (P6); the list MUST be required in production.
- **FR-024**: Destructive platform actions (suspend, reactivate, cancel, create clinic, change channel credentials,
  manage platform administrators, reset a second factor, export the platform audit log) MUST require a second-factor
  confirmation no older than 5 minutes.
- **FR-025**: The roles *platform owner, support, finance, viewer* MUST grant exactly the platform permission matrix of
  §20 (amended), replayed by automated tests; roles are fixed (no custom platform roles).
- **FR-026**: A one-off server command MUST create the first platform owner, refusing a weak password and refusing to
  run when a platform owner exists; platform owners MUST be able to invite, change the role of and deactivate other
  administrators; the last active platform owner MUST NOT be deactivated or demoted; resetting an administrator's
  second factor MUST need a second platform owner (or the server command).

**Operator console (US5, US6, US9)**

- **FR-027**: The console MUST be a separate application on its own address, bilingual (Arabic and English, right-to-left
  correct), built only from the shared kit and tokens, with the same API envelope and click discipline as the clinic
  app.
- **FR-028**: The overview MUST show: clinics by status, clinics created in the last 7 and 30 days, messages sent today
  by channel, queue health, errors in the last hour; each tile MUST open the matching filtered screen.
- **FR-029**: The clinics list MUST show name (both languages), slug, type, country, status, branches, active users
  (30 days), patients, messages this month, storage, created and last activity, with search by name, slug or Owner
  e-mail, filters by status, type and country, paging, and a CSV export recorded in the platform audit log.
- **FR-030**: A clinic's page MUST show tabs for profile (with status history), staff (counts by role; names, e-mails,
  roles, last sign-in, locked — no patient data), branches, channels, usage and the platform audit entries about it.
- **FR-031**: No console screen or platform answer MUST contain patient records, clinical text, documents, images or
  message content; an automated test MUST check platform answers against a list of patient and clinical fields.
- **FR-032**: The health page MUST show the API, database, cache and storage readiness, each queue's waiting, active,
  delayed and failed counts, recent webhook errors, and failed messages per clinic; owners and support MUST be able to
  retry a queue's failed jobs.

**Support tools (US7)**

- **FR-033**: Support MUST be able to find staff by e-mail across clinics (clinic, roles, status, last sign-in, locked),
  send the existing password-reset link, unlock an account and revoke every session of a staff member, through the
  clinic's existing reset, lockout and session rules; the console MUST never set, show or receive a password.
- **FR-034**: Every support action MUST be recorded in the platform audit log and in the clinic's audit log with the
  operator identified.

**Usage metering (US8)**

- **FR-035**: A daily run MUST record per organisation and day: users, active users (signed in within 30 days),
  providers, branches, patients, appointments, messages sent per channel, documents and storage used; one row per
  organisation and day, repeatable without duplicates, filling a missed day on the next run.
- **FR-036**: The clinic's page MUST show the usage history for a chosen period; the overview and the list MUST use the
  latest values.

**Audit (US10)**

- **FR-037**: Every platform request, reads included, successful or refused, MUST create one platform audit entry with
  operator, role, action, target type and id, organisation, reason (when given), address, browser and before/after
  values for changes; entries MUST be immutable (the database refuses changes and deletions).
- **FR-038**: Owners and support MUST be able to search the platform audit log (support: entries about clinics and their
  own); owners MUST be able to export it, recorded as an entry itself.
- **FR-039**: The clinic audit log MUST gain an optional "acting operator" reference, empty for every entry in this
  feature, filled by 028's support sessions; clinic audit screens MUST show it when present.

**Shared design system (US11)**

- **FR-040**: The kit components, design tokens, base styles and the Cairo font MUST live in one shared package used by
  the clinic app and the console; the clinic app's behaviour, appearance, tests and first-download budget MUST stay
  unchanged by the move.
- **FR-041**: The clinic app's automated design, translation-parity and network-client checks MUST also run on the
  console; every console string MUST exist in English and Arabic.

**Cross-cutting**

- **FR-042**: Every new clinic-facing and console-facing message MUST be translated (English and Arabic); refusals
  MUST NOT reveal anything about another organisation.
- **FR-043**: New environment settings (platform signing secret, encryption key, allowed addresses, console address)
  MUST be validated at start-up and documented in App. B; production MUST refuse to start without them.

### Key Entities *(include if feature involves data)*

- **Organization** (changed): gains type, slug, country; status grows to five values and is platform-owned with the plan
  label; status changes are kept as a history.
- **Organization status change**: organisation, previous and new status, reason, operator, time.
- **Platform administrator**: name, e-mail (unique among administrators), password, second-factor secret (encrypted),
  recovery codes (hashed), role, status, last sign-in; belongs to no organisation.
- **Platform audit entry**: operator, role, action, target type and id, organisation, reason, address, browser, changes,
  time; immutable.
- **Tenant channel setting**: organisation, channel, provider, sender identity, encrypted credentials with key identifier,
  status, verified at, last error; WhatsApp phone number id unique across organisations.
- **Tenant daily usage**: organisation, day, users, active users, providers, branches, patients, appointments, messages
  per channel, documents, storage bytes; unique per organisation and day.
- **Audit log entry** (changed): optional acting-operator reference.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With two clinics in one system, 100 % of the routes and jobs in the isolation suite return nothing of the
  other clinic and change none of its rows.
- **SC-002**: Within 60 seconds of a suspension, 100 % of change attempts by the clinic's open sessions are refused and
  no further message is created or sent for it; reactivation restores every action within the same time.
- **SC-003**: An operator reaches any clinic's status, staff counts and usage in at most 2 clicks after sign-in, without
  database access.
- **SC-004**: 100 % of platform requests appear in the platform audit log; 0 patient or clinical fields appear in any
  platform answer (automated scan).
- **SC-005**: 0 channel secrets appear in any answer, log line, error report or export (automated scan).
- **SC-006**: 100 % of console sign-ins require a second factor; 100 % of cross-realm calls (clinic session on platform
  routes and the reverse) are refused.
- **SC-007**: An operator creates a ready-to-use clinic in under 3 minutes, and its Owner can sign in after following
  the e-mailed link.
- **SC-008**: A locked-out Owner is helped (unlock and reset link sent) in at most 3 clicks from the console search.
- **SC-009**: After the shared design system move, 100 % of the clinic app's existing tests pass and its first download
  stays within the 026 budget.
- **SC-010**: Every clinic has one usage record per day; a rerun creates no duplicate.

## Assumptions

- Existing organisations (the pilot clinic and any demo organisation) become *active*, type *dental clinic*, country
  taken from the main branch, slug generated from the English name; nothing is renumbered.
- Clinic staff sign-in (e-mail globally unique, one organisation per user) is unchanged; identity memberships are
  feature 032. No new code reads a user's e-mail to find an organisation outside the sign-in service.
- Platform administrators are few (fewer than 20); the console is used by the operator's staff only, on desktop.
- The console address and the clinic app address are on the same registered domain (`admin.` and `app.`), each with
  its own host-only cookies; the deploy topology for three front-ends is worked out in the plan's research.
- Plans and limits do not exist yet: `subscription_plan` stays a free label editable by platform owners and finance only,
  until 028 replaces it.
- Provider onboarding (WhatsApp business accounts, SMS sender registration) is done by the operator outside the system;
  this feature stores and uses the result.
- The platform's own default channel credentials stay in the environment (as today) and are used only for clinics
  switched to "platform default".
- The health and queue numbers come from the 026 readiness checks and the existing queues; no new monitoring service is
  added.
- Hosting region (D3) and legal documents remain owner and counsel activities; this feature does not block on them but
  the go-live checklist does for a second real tenant.
