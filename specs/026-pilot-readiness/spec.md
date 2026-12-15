# Feature Specification: Pilot Readiness

**Feature Branch**: `026-pilot-readiness`

**Created**: 2026-10-09

**Status**: Draft

**Input**: User description: "Pilot readiness — make the finished MVP safe to run one real dental clinic in production — implements MVP Spec §22 (Acceptance Criteria: the 23-step critical path and the module criteria), §24 Phase 6 (Polish & Pilot), §6 Authentication Flow (session transport), §16 (document storage), §2/§3 (deployment), §17/§19 and Appendix B (new environment variables); covers phases.md Phase 6 "End-to-end workflow testing", "Performance optimization", "Redis caching implementation", "Security audit (auth, RBAC, injection)", "Error handling & edge cases" (remaining), "Data seeding for demo", "User documentation / guide", "Deployment configuration" and the preparation for "Real clinic pilot test"; folds in the security baseline assigned to 026 by docs/saas-docs (decision D14: refactors R6, R8, R9 check, R12, R16; D25 refresh-token transport; T15 backups; T16 supply chain; CURRENT_STATE F9, F10, F13). [...] Every new string in English and Arabic; no change to clinical or billing behaviour." (Full prompt in `specs/README.md` § 026.)

**Source**: MVP Phase 6 (Polish & Pilot) — the last step before a real clinic uses the system. Features 001–025 built
every MVP module, but nothing is yet safe to put on the internet with real patients: the API accepts calls from any
web origin and sends no security headers, sign-in has no protection against guessing from one address, the session
token lives where a script injected into the page could read it, there is no way to deploy the system, no backups,
documents sit on one disk, no automated check runs before a change ships, and the clinic's existing patients would
have to be typed in again one by one. `docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md` milestone **M1 Pilot-ready**
("one real clinic runs a full week in production; backups + restore drill done; CI green; no Critical/High open")
is the exit of this feature, together with the owner's pilot week.

**Spec sections implemented**:
- §22 Acceptance Criteria: the 23-step critical path is automated end to end and the module criteria are re-verified;
  amended (**v1.21**) with *Pilot acceptance* (security, operations and recovery criteria).
- §24 Phase 6: every remaining item (see below).
- §6 Authentication Flow: session transport, revocation, sign-in protection and the first Owner; amended (v1.21).
- §7 Patient Management: importing existing patients and the previous file number; amended (v1.21).
- §15 Reporting: how imported patients are counted (not new registrations, not new patients); amended (v1.21).
- §16 Documents: storage drivers (local disk or S3-compatible object storage); amended (v1.21).
- §2 / §3: deployment, operations, health and logging; amended (v1.21) with *Deployment & Operations*.
- §17 Audit: patient imports and the first-Owner bootstrap are recorded. §18: Patient Import transitions. §19: import
  table and indexes.
  §20: new *Patients Import* row. §21: Pilot-readiness edge cases. Appendix B: new environment variables.

**phases.md items covered**: Phase 6 — End-to-end workflow testing, Performance optimization, Redis caching
implementation (completes it: organisation-scoped keys, verified invalidation), Security audit (auth, RBAC,
injection), Error handling & edge cases (the remaining client states), Data seeding for demo, User documentation /
guide, Deployment configuration, and everything the *Real clinic pilot test* needs except the pilot week itself.
*UI/UX polish* gains only the items listed here.

**MVP spec amendment (v1.21, applied before planning — constitution I)** and **constitution amendment** (principle VII:
`GET /health/ready` joins `GET /health` among the public routes; principle VII session transport note; Technology
Constraints: deployment and CI rows) — both written in the plan phase, before tasks.

**Builds on**: 005 sessions (15-minute access token, 7-day rotating refresh tokens in Redis with reuse rejection,
lockout, single-use reset links); 004 audit log; 008/013/021 patient registration rules, phone matching and duplicate
detection; 012 storage port (`FileStorage`) and authorised document downloads; 014 session-expiry return; 023 log
channel and the communication tick script; 024 CSV helpers with the formula guard; 025 caches, report rules and the
performance seed.

**Out of scope**:
- Tenancy refactors scheduled for 027: required organisation parameters in every repository (R1 rest), tenant status
  enforcement and the platform-owned organisation lifecycle (R3), per-tenant messaging credentials (R5),
  impersonation (R7); platform super-admin, self sign-up, plans and limits.
- Multi-factor sign-in, a per-user list of active sessions, single sign-on.
- Legal documents (privacy notice, data-processing agreement), the hosting-provider and region choice (decision D3 of
  `docs/saas-docs`, the owner's and counsel's), an external penetration test (before the first paying tenant),
  WhatsApp provider onboarding and the pilot week itself — owner activities this feature prepares for.
- Importing clinical history (visits, charts, invoices) from another system; only patient records are imported.
- Separate worker containers, load balancing, read replicas (the *Growth* topology).
- Any change to clinical, billing, messaging or reporting behaviour other than how imported patients are counted.

## Clarifications

### Session 2026-10-09

- Q: The pilot clinic probably has existing patients (paper, Excel or another system). Should 026 include importing
  them? → A: Yes — an Excel/CSV patient import with a preview, duplicate and phone checks, then apply (User Story 5).
- Q: Old patient lists often lack a date of birth or gender, which registration requires — how should the import treat
  such rows? → A: Import them as *incomplete*: the row is imported when the names and phone are valid; a missing date
  of birth or gender marks the patient *Incomplete* and the front desk is asked to complete it at the next visit.

## Decisions taken for the owner

Each is the default a first production deployment of a clinic system expects; the owner can change any of them at
the plan review or the quickstart walk.

- **D1 — One address for the pilot.** The web application and the API are served from the same address behind one
  reverse proxy that holds the TLS certificate (the screens at `/`, the API under `/api`). A staging copy uses the
  same shape on another address. The set-up is provider-agnostic — it runs on one virtual server, and the database,
  Redis and file storage may each be a managed service instead — because where health data is hosted (decision D3)
  is the owner's and counsel's call; the go-live checklist blocks until it is recorded.
- **D2 — Where the session lives.** The long-lived refresh token is kept only in a cookie the page's scripts cannot
  read, sent only over HTTPS, only to the sign-in endpoints of the same site. It is never written to page storage
  and never returned in a response body. The short-lived access token is kept in memory only. Reloading the page or
  opening a new tab restores the session silently. Lifetimes are unchanged (15 minutes / 7 days, §6). The refresh and
  sign-out calls refuse requests that do not come from the application's own address (cross-site request forgery
  protection). Old tokens left in page storage by earlier versions are erased on first load; everyone signs in once
  after the upgrade (no live users exist yet).
- **D3 — Several tabs.** Open tabs never sign the user out by refreshing at the same moment: only one tab refreshes at
  a time and the others reuse its result, and a refresh token presented again within a few seconds of its rotation is
  answered with the same new session instead of being treated as stolen. Re-use after that window is treated as theft and revokes every
  session of the user (new — 005 only refused the replayed token).
- **D4 — Losing access ends every session at once.** Deactivating or deleting a user, an administrator setting a new
  password for them, a password reset and the user changing their own password revoke all of that user's sessions.
  A deactivated user's access token stops working on their next request.
- **D5 — Sign-in protection that fits a clinic.** A clinic's staff usually share one internet address, so limits per
  address are generous and the per-account lockout (5 failures → 15 minutes, §6 rule 8) stays the main guard.
  Defaults, all configurable: 20 **failed** sign-ins per address per 15 minutes (successful sign-ins are not counted,
  so the whole clinic can sign in at the start of a shift); forgot-password 5 per address per hour
  and 3 per e-mail address per hour; reset-password 10 per address per hour; refresh 60 per address per minute; every
  other API call 1,200 per address per minute. A refused request gets a bilingual "Too many attempts — try again in
  N minutes" and the waiting time. Limits are shared by every server instance.
- **D6 — No default credentials in production.** The first Owner of a production clinic is created by a one-off
  command that asks the operator for the e-mail and a password meeting §6 rule 7, refuses well-known and weak
  passwords, and records an audit entry. The development seed (`admin@clinic.com` / a fixed password) refuses to
  run when the environment is production.
- **D7 — Logs, references and error tracking.** The server writes one structured line per request and per error
  with a request reference, the organisation and the user — never passwords, tokens, cookies, request bodies,
  national ids, phone numbers, e-mail addresses or clinical text. Every response carries its reference; an
  unexpected error shows it to the user ("Reference: 7F3K-9Q2M") so the support contact can find the log line.
  Error tracking is optional and off unless the operator configures it; reports are scrubbed of personal data, and
  the runbook recommends a self-hosted or in-region service (decision D3).
- **D8 — Health.** `/health` stays a cheap liveness answer. A new `/health/ready` answers *ready* only when the
  database, Redis and file storage all respond, and 503 otherwise, naming only which dependency is down — no versions,
  hosts or error text.
- **D9 — Documents in object storage, still read only through the API.** Documents, photos and logos can be stored in
  any S3-compatible private bucket instead of the local disk. Files keep being streamed through the existing
  authorised endpoints (permission, organisation and private-document checks, audited reads) — no public and no
  pre-signed file links are handed out, which is stricter than the short-lived links of `docs/saas-docs` R16. A
  one-off copy command moves existing local files into the bucket, verifies every file and can be re-run safely.
- **D10 — Backups the server itself cannot read.** The database is dumped every hour (kept 48 hours) and every day
  (kept 35 days) to storage in a separate account, encrypted with the owner's public key: the server can write
  backups but cannot decrypt them; the private key is kept offline by the owner. Documents are covered either by a
  versioned bucket or, on the local disk, by the backup job copying them. A managed database with point-in-time
  recovery is recommended (data loss ≤ 15 minutes); on a single server the hourly dump bounds the loss to one hour —
  the go-live checklist records which applies. A restore procedure rebuilds the system in a fresh database and
  checks it; a restore drill is done before go-live and every quarter.
- **D11 — Releases and rollback.** Each release is a pair of images labelled with its commit. Deploying applies the
  database migrations, then starts the new release; rolling back starts the previous images. From 026 on, a migration
  must keep working with the previous release (add first, remove in a later release) so a rollback never needs a
  database restore; the constitution's plan gate and the CI check enforce it. While the API restarts, the proxy shows a
  bilingual maintenance page to a page that is loaded, and the open application shows *Service restarting* and retries
  its reads instead of failing.
- **D12 — Continuous integration.** Every push and pull request runs lint, type checks, both test suites against a
  real database and Redis, both builds, the migration check (fresh database + no drift between the schema and the
  migrations), the dependency audit (fails on high or critical advisories in runtime dependencies; development-only
  advisories are reported), the image builds and the end-to-end journey. `master` only receives commits whose checks
  passed.
  *(amended 2026-11-06, DOC-02: hosted GitHub CI is disabled by the owner; the checks are run locally and recorded, see `.specify/memory/constitution.md` 1.4.2 and `.github/workflows/ci.yml`.)*
  *(amended 2026-12-15, CI-01: `push` runs on `master` only. A feature branch is covered by its pull request; a branch without one is dispatched by hand. The checks are unchanged.)*
- **D13 — The critical path, automated.** The 23 steps of §22 run as one automated journey in a real browser against
  the built images with the message channel set to *log*: the 24-hour reminder is produced by running the
  communication tick at a chosen time. An Arabic pass checks the main screens (sign-in, patient registration, booking,
  the visit, the invoice, the dashboard) render right-to-left with no untranslated text.
- **D14 — Performance budgets.** On a server with 2 virtual CPUs and 4 GB of memory, with the pilot-plus dataset
  (D15), uncached: patient search, the calendar day, the *Today* board, the patient hub, the invoice list and the
  audit-log list answer within 500 ms for 95% of calls; the dashboard within 1 s. The first screen after sign-in is
  usable within 3 s on a 10 Mbit/s connection with an empty browser cache, and moving between screens within 1 s. The
  application's first download has a fixed size budget set in the plan from today's measurement; the CI build fails
  when it is exceeded.
- **D15 — Pilot-plus dataset.** A development-only command generates one organisation with 20,000 patients and two
  years of activity: about 60,000 appointments, 45,000 visits, 45,000 invoices, 50,000 payments and 1,000,000 audit
  entries. Budgets are measured on it.
- **D16 — Cache keys carry the organisation.** Every cached answer is stored under a key that starts with its
  organisation, and a test with two organisations proves a cached answer is never served across them (F13).
- **D17 — Clear states instead of generic failures.** The application shows, in the user's language: *too many
  attempts* with the waiting time; a *no connection* bar that disappears when the connection returns; *Service
  restarting* — reads are retried automatically, a save is never repeated automatically (it may already have gone
  through) and the user retries it; the existing *session expired* return (014); and for anything
  unexpected a message with the reference (D7). What the user typed in an open form is never lost in any of these.
- **D18 — A demo clinic for training and screenshots.** One command creates a separate demo organisation (*Demo Dental
  Clinic / عيادة الأسنان التجريبية*) with fictional bilingual people, phone numbers from a reserved test range and the
  log-only message channel: staff in every role, about 300 patients, three months of past and one month of future
  appointments, visits with findings, charts, periodontal exams, treatment plans, invoices, payments, credit notes,
  messages, segments and a campaign. Running it again does not duplicate anything; `--reset` rebuilds the demo
  organisation from scratch. It refuses to run in production and never touches another organisation.
- **D19 — Help inside the application.** A *Help* entry in the header opens a guide for the reader's roles in their
  language: short task pages (one task, numbered steps, where to click) covering every critical-path step that role
  performs, plus the support contact the operator configured. It is reachable in one click from every screen; the
  screen's own topic opens in two. The guide ships with the application (no external site). Screenshots are added
  after the owner's walk; the guide is complete without them.
- **D20 — Security review.** A review of authentication, sessions, access control (§20 replay), injection, file
  uploads and downloads, exports, headers and dependencies against the OWASP Top 10 is written to
  `docs/audits/2026-10-security-review.md`. Every Critical or High finding is fixed in 026; Medium and Low are listed
  with an owner feature. Automated guards fail the build on unsafe raw SQL, unsafe HTML insertion in the client and an
  open cross-origin policy.
- **D21 — Patient import.** Owners and Admins (new *Patients Import* permission) upload a CSV or Excel file of up to
  10,000 rows and 5 MB, using a downloadable bilingual template. The registration rules apply (§7: English first and
  last name and phone are required; phone numbers canonicalised with the branch country), except that a missing date
  of birth or gender does not refuse the row: the patient is imported as *Incomplete* (clarification 2026-10-09) and
  completed at the next visit; a date of birth or gender that is present but invalid still refuses the row. National
  id, nationality, preferred language, Arabic names, middle names, secondary/WhatsApp numbers, e-mail, address, city,
  blood type, emergency contact, allergies, chronic conditions, medications, notes and the previous file number are
  optional. A preview sorts every row into *Ready*, *Possible duplicate* (matching an existing patient or another row
  by phone with the same name, by national id, or by name and date of birth — skipped unless ticked) and *Refused*
  (with the reason per row, downloadable). Applying creates the patients in the chosen branch with new patient numbers
  and keeps the clinic's old file number (searchable). Imported patients never receive marketing consent from a file.
  An import can be undone within 30 days for the patients nobody has touched since. The file is read in the browser
  and never stored; the checked rows are kept on the import only until it is applied or discarded (24 hours at most
  for an unapplied preview), then only the counts remain. A holder may send at most 10 previews an hour.
- **D22 — Imported patients in reports.** Imported patients were already the clinic's patients: they are not counted
  as new registrations (they appear as *Imported* in the patient report) and their first visit after go-live counts
  as *returning*, not *new* (§15, 025 D10).
- **D23 — Runbook and pilot exit.** The operations documents (go-live checklist, first-day clinic set-up, support and
  bug intake, incident response, backup and restore drill, release and rollback) live in the repository. The pilot
  ends when one clinic has run five consecutive working days in production with real staff doing every critical-path
  step, backups verified every day, one restore drill done, and no Critical or High defect open.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sessions that cannot be stolen and end when access ends (Priority: P1)

A receptionist signs in on the front-desk computer, works all day across several tabs and reloads pages without being
signed out. Nothing a script on the page could read would let someone else continue her session. When the owner
deactivates a doctor who has left, or resets someone's password, that person is signed out everywhere at once.
Someone guessing passwords from one address is slowed down without blocking the clinic's own staff, who share the
clinic's internet address. A production clinic starts with an Owner whose password the operator chose — there is no
known default account.

**Why this priority**: §6 Authentication Flow, `docs/saas-docs` D25, threats T6 and T9, F9; a stolen or surviving
session exposes health data. Nothing goes on the internet without it.

**Independent Test**: sign in, reload, open a second tab, wait past the access-token lifetime with both tabs open and
check both stay signed in; check page storage holds no session token; deactivate the user from another account and
check the next request of the first session fails; make 21 failed sign-ins from one address and check the 21st is
refused with the bilingual waiting message while 20 successful sign-ins from that address are not; run the production bootstrap with a weak password and check it refuses;
run the development seed with a production environment and check it refuses.

**Acceptance Scenarios**:

1. **Given** a signed-in user, **When** they reload the page or open a new tab, **Then** they stay signed in without
   typing anything and no session token is readable from page storage or page scripts.
2. **Given** two tabs open past the access-token lifetime, **When** both make requests at the same moment, **Then**
   both continue and the user is not signed out.
3. **Given** a refresh token presented again well after it was rotated, **When** the refresh is attempted, **Then**
   every session of that user is revoked (new: 005 only refused the replayed token).
4. **Given** a signed-in doctor, **When** an Owner deactivates or deletes them, or sets a new password for them,
   **Then** the doctor's next request is refused and every one of their sessions is gone.
5. **Given** a user who resets or changes their own password, **When** the change is saved, **Then** every other
   session of theirs ends.
6. **Given** one address that has made 20 failed sign-ins in 15 minutes, **When** it tries again, **Then** it is
   refused with "Too many attempts — try again in N minutes" in the user's language, while staff signing in from
   another address are unaffected; successful sign-ins from the clinic's address never count towards the limit.
7. **Given** a request to refresh or sign out that does not come from the application's own address, **When** it
   arrives, **Then** it is refused and no session changes.
8. **Given** a fresh production database, **When** the operator runs the first-Owner command with a password that
   breaks §6 rule 7 or is a well-known password, **Then** it refuses; with a valid password it creates the Owner and
   an audit entry.
9. **Given** the production environment, **When** someone runs the development seed or the demo-clinic command,
   **Then** it refuses and changes nothing.

---

### User Story 2 - A hardened front door (Priority: P1)

The server answers only the clinic's own web application, tells browsers to refuse framing, sniffing and mixed
content, refuses oversized requests, and knows the real client address behind the proxy. A cached answer for one
clinic is never served to another. A written security review records what was checked and every serious finding is
fixed.

**Why this priority**: F9 and F13, threats T1–T2, T9, T16; §24 Phase 6 *Security audit (auth, RBAC, injection)*.

**Independent Test**: call the API from an origin that is not configured and check the browser is not allowed to read
the answer; check every response carries the security headers; send a body larger than the limit and check it is
refused; check audit entries and rate limits use the client address passed by the proxy; with two organisations,
warm every cache for organisation A and check organisation B never receives A's cached answer; read the security
review and check each Critical/High item links to its fix.

**Acceptance Scenarios**:

1. **Given** a request from a web origin not in the configured list, **When** a browser makes it, **Then** the browser
   is not allowed to read the response; the configured origin works as before.
2. **Given** any response, **When** it is received, **Then** it carries the security headers (content security policy,
   no framing, no type sniffing, strict transport, referrer policy).
3. **Given** a request body above the configured size (document uploads keep their own limit), **When** it is sent,
   **Then** it is refused with a bilingual message.
4. **Given** the server behind the reverse proxy, **When** a request arrives, **Then** rate limits and audit entries
   use the client's address, not the proxy's, and a forged address header from outside the proxy is ignored.
5. **Given** two organisations with cached patient, calendar, slot, dashboard and report answers, **When** the second
   organisation asks the same questions, **Then** it never receives the first one's cached answer.
6. **Given** the codebase, **When** the build runs, **Then** it fails on raw SQL built from unescaped values, on HTML
   inserted into the page without sanitising, and on an open cross-origin policy.
7. **Given** the security review, **When** it is read, **Then** every finding has a severity, and every Critical or
   High one is fixed in this feature with a test that would have caught it.

---

### User Story 3 - Deploy the clinic and see that it is healthy (Priority: P1)

The operator puts the system on a server with one command set: the database, Redis, the API, the web application, the
reverse proxy with a certificate and the backup job. Migrations run on deploy. A readiness check tells the hosting
monitor whether the system can serve. Logs say what happened without revealing patient data, and an error a user sees
carries a reference that leads to its log line. A bad release is rolled back by starting the previous one.

**Why this priority**: §24 Phase 6 *Deployment configuration*; without it there is no pilot.

**Independent Test**: on an empty server, follow the deployment guide; check the application opens over HTTPS, sign
in with the bootstrapped Owner, run one critical-path step; stop Redis and check `/health/ready` answers 503 naming
Redis and the open application shows *Service restarting*, start it again and check recovery; provoke a server error
and check the user sees a reference that matches exactly one log line with no personal data; deploy a newer image and
roll back to the previous one without losing data.

**Acceptance Scenarios**:

1. **Given** an empty server with the documented prerequisites, **When** the operator follows the deployment guide,
   **Then** the clinic is reachable over HTTPS with a valid certificate, migrations are applied and `/health/ready`
   answers ready.
2. **Given** the database, Redis or file storage is down, **When** `/health/ready` is called, **Then** it answers 503
   and names only the dependency that is down; `/health` still answers.
3. **Given** a request, **When** it is logged, **Then** the log line holds the reference, method, path without query
   values, status, duration, organisation and user — and never a password, token, cookie, body, national id, phone
   number, e-mail address or clinical text.
4. **Given** an unexpected server error, **When** the user sees it, **Then** the message shows the reference, and the
   same reference finds the error's log line (and the error-tracking report when configured, scrubbed of personal
   data).
5. **Given** a release that misbehaves, **When** the operator rolls back, **Then** the previous release runs against
   the same database without a restore.
6. **Given** the API restarting during a deploy, **When** a user is working, **Then** the open application shows
   *Service restarting* (a page loaded meanwhile gets the proxy's bilingual maintenance page), their form is kept, and
   the application resumes by itself when the API is back.

---

### User Story 4 - Nothing the clinic records is lost (Priority: P1)

Every hour the database is backed up, encrypted so that only the owner's offline key can open it, and stored away from
the server; daily copies are kept for 35 days. Documents and X-rays live in a private bucket (or are copied by the
backup job). Before go-live, and every quarter, the operator restores the latest backup into a fresh database and
checks it.

**Why this priority**: F10, threat T15; a clinic cannot run on one disk with no copy.

**Independent Test**: run the backup job, check the encrypted file arrives in the backup storage and cannot be opened
without the owner's key; restore it into an empty database with the restore procedure and check record counts and
migration state match; switch the storage to a bucket, run the copy command (twice) and check every document opens
and the second run copies nothing; check old backups beyond retention are removed.

**Acceptance Scenarios**:

1. **Given** the backup schedule, **When** an hour passes, **Then** a new encrypted database dump is in the backup
   storage, and the server holds no key able to decrypt it.
2. **Given** backups older than the retention (48 hours for hourly, 35 days for daily), **When** the job runs,
   **Then** they are removed and newer ones are kept.
3. **Given** the latest backup and the owner's key, **When** the operator follows the restore procedure into a fresh
   database, **Then** the system starts on it, the verification reports matching record counts per table and the
   migration state, and the drill's duration is recorded.
4. **Given** a backup job that fails, **When** it fails, **Then** an alert line is logged, the heartbeat monitor
   receives no success ping and alerts the operator, nothing is deleted, and the next run is not blocked.
5. **Given** documents on the local disk, **When** the operator switches to a bucket and runs the copy command,
   **Then** every file is copied and verified by checksum, a re-run copies nothing new, and a dry run lists what would
   be copied.
6. **Given** documents in a bucket, **When** a user opens one, **Then** it is served through the same authorised
   endpoint as before (permission, organisation and private flag checked; the read audited) and no file link is ever
   exposed.

---

### User Story 5 - Bring the clinic's existing patients (Priority: P1)

Before go-live the clinic's Admin downloads the import template, pastes their patient list from Excel (or exports
from their old system), uploads it, and sees exactly what will happen: which rows are ready, which look like
duplicates and which are refused and why. They fix the sheet, upload it again, and apply. Every patient arrives with a
new patient number and their old file number, so the front desk can find them by either.

**Why this priority**: owner decision (clarification 2026-10-09); without it the pilot's first weeks are spent
retyping the clinic's patient list.

**Independent Test**: as an Admin, upload a file of 1,000 rows containing valid rows, a row missing a date of birth
(imported as incomplete), a row with an impossible date of birth (refused), a row with an invalid phone, two rows with the same phone and name and a row matching an existing patient's national id; check
the preview groups and reasons; apply; check the patients exist with new numbers, are found by old file number,
phone and name, and have no marketing consent; undo the import after opening one patient's appointment and check only
the untouched patients are removed; check the audit log and the patient report.

**Acceptance Scenarios**:

1. **Given** an Owner or Admin, **When** they open *Patients → Import*, **Then** they can download a template with
   bilingual column headings and upload a CSV or Excel file; other roles do not see the entry and the API refuses them.
2. **Given** an uploaded file, **When** the preview is ready, **Then** every row is in exactly one group — *Ready*,
   *Possible duplicate* (with the matching patient or row) or *Refused* (with the reason) — with counts, and the
   refused rows download as a file with a reason column.
3. **Given** the preview, **When** the Admin ticks some possible duplicates and applies, **Then** the ready and ticked
   rows become patients in the chosen branch with new patient numbers, the others are skipped, and the result shows
   created, skipped and refused counts.
4. **Given** an imported patient, **When** anyone searches by the old file number, phone, national id or name, **Then**
   the patient is found, and the profile shows the previous file number.
5. **Given** a row without a date of birth or gender, **When** it is imported, **Then** the patient is marked
   *Incomplete*, the receptionist sees the mark when booking or checking them in, and *Complete details* opens the
   missing fields in one click; a present but invalid value refuses the row instead.
6. **Given** an imported patient, **When** their marketing consent is checked, **Then** they have none until staff
   record it (service messages follow the existing rules).
7. **Given** an applied import less than 30 days old, **When** the Admin undoes it, **Then** the patients nobody has
   touched since (no appointment, visit, invoice, payment, document, message or edit) are removed, the others are
   kept and listed, and the undo is audited.
8. **Given** an import, **When** it is applied or discarded, **Then** its rows are removed and only the counts remain
   (the file itself is read in the browser and never stored); a preview never applied is discarded automatically
   after 24 hours.
9. **Given** imported patients, **When** the owner opens the patient report, **Then** they are counted as *Imported*,
   not as new registrations, and their first visit after the import counts as *returning*.

---

### User Story 6 - Every change is proven before it ships (Priority: P1)

A change pushed to the repository is checked automatically: lint, types, both test suites, both builds, migrations on
an empty database, schema drift, the dependency audit, the images, and the whole critical path in a browser. A change
that breaks any of them never reaches `master`.

> **Amended 2026-11-06 (DOC-02):** the pipeline is defined in `.github/workflows/ci.yml`, but the owner keeps hosted GitHub CI disabled and merges go straight to `master` (no pull requests), so no hosted run gates `master`. The real gate is the same checks run locally and recorded in the feature's `quickstart.md` (`.specify/memory/constitution.md` 1.4.2, lines 231, 289). Re-enabling CI is an owner decision.

**Why this priority**: §22 critical path, §24 Phase 6 *End-to-end workflow testing*, threat T16; the pilot cannot
depend on someone remembering to run every suite.

**Independent Test**: push a branch with a deliberately failing test, a lint error, a migration that drifts from the
schema, a known-vulnerable runtime dependency and a broken critical-path step (one at a time) and check each run fails
at the right check; push a clean branch and check every check passes and the run publishes the end-to-end recording
on failure.

**Acceptance Scenarios**:

1. **Given** a push or pull request, **When** the pipeline runs, **Then** it runs lint, type checks, the server and
   client suites against a real database and Redis, both builds, the migration check, the dependency audit, the image
   builds and the end-to-end journey, and reports each separately.
2. **Given** a schema change without a matching migration, or a migration that does not apply to an empty database,
   **When** the pipeline runs, **Then** it fails at the migration check.
3. **Given** a high or critical advisory in a runtime dependency, **When** the pipeline runs, **Then** it fails;
   development-only advisories are reported without failing.
4. **Given** the built images, **When** the end-to-end journey runs the 23 steps of §22, **Then** every step passes in
   English and the Arabic pass finds no untranslated text and a right-to-left layout on the main screens.
5. **Given** a failing end-to-end step, **When** the run ends, **Then** the screenshots and trace of the failure are
   kept with the run.
6. **Given** a client build above the download-size budget, **When** the pipeline runs, **Then** it fails and names
   the budget and the size.

---

### User Story 7 - Fast at a real clinic's size (Priority: P2)

With two years of a busy clinic's data, the front desk finds a patient, opens the day's calendar and the *Today* board
without waiting; the doctor opens the patient hub at once; the owner's dashboard and the invoice list stay quick.

**Why this priority**: §24 Phase 6 *Performance optimization* (P0) and *Redis caching implementation*; slow screens at
the front desk are the first thing a clinic notices.

**Independent Test**: generate the pilot-plus dataset, run the timing script for each busiest read uncached on the
reference server size, compare with the budgets of D14; load the application with an empty cache on a throttled
10 Mbit/s connection and time the first usable screen.

**Acceptance Scenarios**:

1. **Given** the pilot-plus dataset, **When** each busiest read is timed uncached, **Then** 95% of calls meet its
   budget (500 ms; the dashboard 1 s).
2. **Given** an empty browser cache on a 10 Mbit/s connection, **When** a user signs in, **Then** the first screen is
   usable within 3 s, and later screens open within 1 s.
3. **Given** a read that misses its budget, **When** it is fixed, **Then** the fix (index, query or cache with
   invalidation) keeps every existing test green and the timing script shows the budget met.
4. **Given** a cached answer, **When** the data behind it changes, **Then** the next read reflects the change (no stale
   calendar, slots, patient or dashboard after a write).

---

### User Story 8 - Clear messages when something goes wrong (Priority: P2)

When the clinic's internet drops, the receptionist sees a *No connection* bar instead of a broken screen, and what she
typed is still there when it comes back. When the server is restarting she sees that it is, and the page carries on by
itself. Unexpected errors show a short reference she can read to support.

**Why this priority**: §24 Phase 6 *Error handling & edge cases* (remaining); pilots fail on confusing failures.

**Independent Test**: with a form half filled, switch the browser offline, then online; stop the API, then start it;
trigger the rate limit; trigger a server error; check each state in English and Arabic and that the form content
survives.

**Acceptance Scenarios**:

1. **Given** the browser loses its connection, **When** the user acts, **Then** a *No connection* bar appears, nothing
   is lost, and the bar disappears when the connection returns.
2. **Given** the API answers 502/503/504 or does not answer, **When** the user acts, **Then** a *Service restarting*
   state shows; a read is retried automatically with increasing waits and the screen recovers without a reload; a
   save is not repeated automatically — the dialog stays open with its values and the user saves again once the
   service is back.
3. **Given** a 429 answer, **When** it arrives, **Then** the message says how long to wait, in the user's language.
4. **Given** an unexpected error, **When** it arrives, **Then** the message shows the reference and the support
   contact (D19).
5. **Given** any of these states, **When** the user had a form open, **Then** the values they typed are kept.

---

### User Story 9 - Learn the system before and during the pilot (Priority: P2)

The owner trains the staff on a demo clinic full of realistic, fictional patients. During the pilot, any user opens
*Help*, finds the task they are stuck on for their role, in their language, and follows the steps; the support
contact is right there.

**Why this priority**: §24 Phase 6 *Data seeding for demo* and *User documentation / guide* (P1).

**Independent Test**: run the demo command twice (no duplicates), sign in as each demo role and walk one task of that
role; open *Help* from three different screens as each role in both languages and check the task list matches the
role and every critical-path step of that role has a page.

**Acceptance Scenarios**:

1. **Given** a non-production environment, **When** the operator runs the demo command, **Then** a demo organisation
   exists with staff in every role and the data listed in D18; running it again changes nothing; `--reset` rebuilds it.
2. **Given** the demo organisation, **When** any message is "sent", **Then** it goes only to the log channel.
3. **Given** any screen, **When** the user clicks *Help*, **Then** the guide opens on the tasks of their roles in their
   language, with the current screen's topic first.
4. **Given** the guide, **When** each role's tasks are listed, **Then** every §22 step that role performs has a task
   page, and every page has both languages.
5. **Given** the operator configured a support contact, **When** the guide or an error message shows it, **Then** it
   is the configured phone / WhatsApp / e-mail; with none configured, the line is hidden.

---

### User Story 10 - Run the pilot (Priority: P3)

The owner and operator follow one checklist to go live, set the clinic up on day one, know how staff report a problem,
what to do in an incident, and when the pilot is finished.

**Why this priority**: §24 Phase 6 *Real clinic pilot test* (P0) — the pilot itself is the owner's activity; this story
gives it its instructions.

**Independent Test**: a person who has not seen the system follows the go-live checklist and the deployment guide on a
staging server and reaches a working clinic with a restore drill done, using only the documents.

**Acceptance Scenarios**:

1. **Given** the go-live checklist, **When** it is followed, **Then** it covers hosting decision D3, secrets, address
   and certificate, first Owner, backups verified, restore drill done, monitoring, support contact, clinic set-up
   (branch, hours, rooms, users, services, templates) and patient import, each with a tick and who did it.
2. **Given** an incident (suspected account compromise, data loss, outage), **When** the runbook is followed, **Then**
   it gives the steps: contain (revoke sessions, rotate secrets, take the system offline), assess through the audit
   log, restore, notify, post-mortem.
3. **Given** a staff member reports a problem, **When** they use the intake described in *Help*, **Then** the report
   carries the reference, the screen, the time and the steps, and the runbook says who triages it and how fast.
4. **Given** the pilot exit criteria (D23), **When** the pilot week ends, **Then** the owner can tick each one or record
   why not.

---

### Edge Cases

- **Cookies blocked** by the browser: sign-in still succeeds for the page's lifetime, and a bilingual notice says the
  session will not survive a reload until cookies are allowed for the clinic's address.
- **Clock skew** between the browser and the server: session restoration and expiry never depend on the browser's
  clock.
- **A user signed in on two computers** and deactivated: both sessions end at once.
- **The whole clinic behind one address** during a busy morning: successful sign-ins never count towards the address limit (D5);
  per-account lockout stops one person's repeated wrong passwords, and 20 failures from the address pause it.
- **The proxy's address header is forged** by a client calling the server directly: it is ignored; only the configured
  proxy is trusted.
- **Redis is down**: no session can be issued or refreshed (005 rule kept), rate limits fail closed for sign-in and
  open for other reads (logged), readiness answers 503 and the application shows *Service restarting*.
- **Object storage is down**: uploads and downloads fail with a bilingual message, the rest of the system works,
  readiness answers 503 naming storage.
- **A backup runs while a migration runs**: the dump is consistent (a single snapshot); the restore of such a dump
  lands on the migration state recorded inside it.
- **The backup storage is full or unreachable**: the job fails, alerts, keeps the last good backups and does not delete
  anything.
- **Restore into an environment with a different storage**: the restore procedure covers documents separately and the
  verification lists documents whose files are missing.
- **A release with a migration is rolled back**: allowed only because migrations are backward-compatible (D11); a
  release whose migration is not is marked in its notes and cannot be rolled back without a restore — the CI check
  prevents this by default.
- **Import file in a legacy encoding** (Windows Arabic) or with a byte-order mark: the file is read correctly or
  refused with a bilingual "Save the file as UTF-8 CSV or Excel" message — never imported as garbled text.
- **Import rows with Arabic-Indic digits, spaces or dashes in phone numbers and dates in day/month/year order**: digits
  are normalised; the template states the expected date format; an ambiguous date is refused with the reason.
- **Import rows with only an Arabic name**: refused (the English first and last name are required, §7); the reason
  says so.
- **An incomplete patient** (no date of birth or gender) has an age shown as *Unknown* everywhere — never as age 0 —
  and matches no age or birth-month segment condition; the visit, billing and messaging flows work as for any
  patient.
- **Import file with formulas or values starting with `=`, `+`, `-`, `@`**: stored as plain text, never evaluated; the
  refused-rows file is written with the formula guard (024).
- **Two Admins import at once** into the same organisation: patient numbers stay unique per organisation (consecutive
  within each chunk; none lost to a chunk that fails and is retried); duplicates between the two files are detected at
  apply time.
- **An import is undone after some of its patients were merged or edited**: those are kept and listed as *Kept —
  changed since import*.
- **The 30-day undo window passes**: the undo action disappears; the import stays listed for audit.
- **Help opened on a screen without its own topic**: the role's task list opens.
- **Demo command on a database that already holds the demo organisation from an older version**: `--reset` is required
  and the message says so.
- **Performance test data in a shared database**: the generator refuses any environment other than development and
  refuses an organisation that holds real data.

## Requirements *(mandatory)*

### Functional Requirements

**Sessions and sign-in (§6, D2–D6)**

- **FR-001**: The system MUST keep the refresh token only in a cookie that page scripts cannot read, sent only over
  HTTPS and only to the authentication endpoints of the same site; it MUST NOT return the refresh token in any
  response body nor accept one from a request body.
- **FR-002**: The client MUST keep the access token in memory only, MUST restore the session on reload and in new
  tabs through a refresh, and MUST erase session tokens left in page storage by earlier versions.
- **FR-003**: The refresh and sign-out endpoints MUST refuse requests that do not originate from the application's
  configured address (cross-site request forgery protection).
- **FR-004**: Concurrent refreshes from several tabs of one browser MUST NOT sign the user out: the client MUST let only
  one refresh run at a time across tabs, and the server MUST answer a refresh token presented again within a short
  grace window after its rotation with the same new session; re-use after the window MUST be refused and MUST revoke every session
  of the user.
- **FR-005**: Deactivating or deleting a user, an administrator setting their password, a password reset and a
  self-service password change MUST revoke every session of that user; a deactivated or deleted user's access token
  MUST be refused on their next request.
- **FR-005a**: A signed-in user MUST be able to change their own password from the user menu by giving the current
  password and a new one meeting §6 rule 7 (staff otherwise keep the password an administrator chose); the change is
  audited without the passwords, keeps the current session and ends every other session.
- **FR-006**: Password-reset tokens MUST be stored only in a hashed form; a reset link MUST stay single-use and expire
  after 60 minutes (§6).
- **FR-007**: The system MUST limit requests per client address with the defaults of D5 (sign-in, forgot-password per
  address and per e-mail, reset-password, refresh, all other API calls), configurable per environment and shared
  across server instances, and MUST answer a refused request with 429, the waiting time and a bilingual message.
- **FR-008**: The per-account lockout of §6 rule 8 MUST stay unchanged and independent of the per-address limits.
- **FR-009**: A production environment MUST NOT contain default credentials: the first Owner MUST be created by a
  one-off command that requires the e-mail and a password meeting §6 rule 7, refuses well-known weak passwords, refuses
  to create a second first-Owner when one exists, and records an audit entry; the development seed and the demo and
  performance-data commands MUST refuse to run in production.

**Web security baseline (F9, D20)**

- **FR-010**: The API MUST allow cross-origin reads only from the configured list of origins; with none configured in
  production the server MUST refuse to start.
  > **Amended 2026-11-06 (DOC-02):** since 034 the allow-list is `CLIENT_URL` + `CORS_ORIGINS` + live clinic addresses (`<slug>.<APP_BASE_DOMAIN>` and active custom domains); a failed lookup answers false (`server/src/middleware/security.middleware.ts:25-31`, used by `corsPolicy` at :111-117).
- **FR-011**: Every response MUST carry security headers: a content security policy (no inline scripts for the web
  application; nothing allowed for API responses), framing refused, type sniffing refused, strict transport security,
  a strict referrer policy and a restrictive permissions policy.
- **FR-012**: JSON and form request bodies MUST be limited to a configured size (default 1 MB; uploads keep their own
  limits) and refused above it with a bilingual message.
- **FR-013**: The server MUST take the client address from the configured trusted proxy only, for rate limits and
  audit entries, and MUST ignore address headers from anything else.
- **FR-014**: Every cache key MUST start with its organisation; a two-organisation test MUST prove no cached answer
  (patient, search, calendar day, slots, *Today*, dashboard, reports) is served across organisations, and that every
  write that changes a cached answer clears it.
- **FR-015**: Automated guards MUST fail the build on raw SQL assembled from unescaped values, on HTML inserted into the
  page without sanitising, and on an unrestricted cross-origin policy.
- **FR-016**: A security review against the OWASP Top 10 (authentication, sessions, access control including the §20
  replay, injection, uploads and downloads, exports, headers, dependencies, logging) MUST be recorded in
  `docs/audits/2026-10-security-review.md`; every Critical or High finding MUST be fixed in this feature with a test;
  Medium and Low findings MUST be listed with the feature that will fix them.

**Observability (D7, D8)**

- **FR-017**: `GET /health` MUST stay a public liveness answer; a new public `GET /health/ready` MUST answer *ready*
  only when the database, Redis and file storage respond within a short timeout, and 503 otherwise naming only the
  failing dependency.
- **FR-018**: Every response MUST carry a request reference (accepted from the proxy when present, generated
  otherwise); error responses MUST include it in the error envelope; the client MUST show it on unexpected errors.
- **FR-019**: The server MUST write structured log lines (one per request, one per error, one per background-job
  failure) with the reference, method, path without query values, status, duration, organisation and user, and MUST
  redact passwords, tokens, cookies, request bodies, national ids, phone numbers, e-mail addresses and clinical text
  everywhere in logs; a test MUST prove a request carrying each of these leaves no trace of them in the log output.
- **FR-020**: When an error-tracking destination is configured, server and client errors MUST be reported with the
  reference and with personal data scrubbed; with none configured nothing is sent anywhere.

**File storage (§16, D9)**

- **FR-021**: The system MUST support an S3-compatible private bucket as document, photo and logo storage alongside
  the local disk, selected by configuration, with the same organisation-prefixed keys.
- **FR-022**: Files MUST keep being served only through the existing authorised endpoints (permission, organisation and
  private-document checks, audited reads); the system MUST NOT hand out public or pre-signed file links.
- **FR-023**: A one-off copy command MUST copy every stored file from the local disk to the bucket, verify each by
  checksum, skip files already copied, report what it did, support a dry run, and never delete the source.

**Backups and recovery (D10)**

- **FR-024**: A backup job MUST dump the database every hour (kept 48 hours) and every day (kept 35 days) as one
  consistent snapshot, encrypt it with a public key so the server cannot decrypt it, and store it in separately
  configured storage; it MUST delete only backups beyond retention and only after a newer backup succeeded.
- **FR-025**: When documents are on the local disk, the backup job MUST also copy new and changed files to the backup
  storage; when they are in a bucket, the deployment guide MUST require bucket versioning.
- **FR-026**: Each successful backup MUST ping a configured heartbeat monitor, so a failed or missing backup alerts the
  operator through that monitor; a failure MUST also be logged as an alert line and MUST NOT stop the next run.
- **FR-027**: A restore procedure MUST rebuild the system from a chosen backup into a fresh database and verify it
  (record counts per table, migration state, documents whose files are missing), recording how long it took.
- **FR-028**: The pipeline MUST rehearse a backup and restore round trip on a seeded database on every run of the
  default branch.

**Deployment and releases (D1, D11)**

- **FR-029**: The repository MUST provide images for the API and for the web application, a single-server pilot
  configuration (reverse proxy with automatic TLS, database, Redis, API, web application, backup job, persistent
  Redis), a production environment template listing every variable with its purpose, and a deployment guide.
- **FR-030**: The runtime version MUST be pinned for both workspaces and used identically by local tooling, the
  pipeline and the images; production images MUST contain no development dependencies and run as an unprivileged user.
- **FR-031**: Deploying MUST apply pending migrations before the new release starts serving and MUST stop if a
  migration fails, leaving the previous release running.
- **FR-032**: Rolling back MUST be possible by starting the previous release's images; the pipeline MUST flag a
  migration that removes or renames a column or table still used by the previous release.
- **FR-033**: While the API is unavailable, the proxy MUST serve a bilingual maintenance page for navigations and a 503
  answer for API calls.
- **FR-034**: The server MUST refuse to start in production when a required secret is missing, is a known example
  value, or is too short.

**Continuous integration (D12, D13)**

- **FR-035**: Every push and pull request MUST run: lint, type checks, the server suite against a real database and
  Redis, the client suite, both builds, the migration check (apply to an empty database; no drift between schema and
  migrations), the dependency audit (failing on high or critical advisories in runtime dependencies), the image builds,
  the client download-size budget and the end-to-end journey.

  > **Amended 2026-11-06 (DOC-02):** the pipeline is defined in `.github/workflows/ci.yml`, but the owner keeps hosted GitHub CI disabled and merges go straight to `master` (no pull requests), so no hosted run gates `master`. The real gate is the same checks run locally and recorded in the feature's `quickstart.md` (`.specify/memory/constitution.md` 1.4.2, lines 231, 289). Re-enabling CI is an owner decision.
  >
  > **Amended 2026-12-15 (CI-01):** `push` now runs on `master` only. A feature branch is verified by its `pull_request` run, which runs the same jobs and produces the same check names; a branch with no pull request runs nothing automatically and is started by hand with `workflow_dispatch`. The checks themselves are unchanged.
- **FR-036**: The end-to-end journey MUST perform the 23 steps of §22 in a real browser against the built images in
  English, with message sending on the log channel and the 24-hour reminder produced by running the communication tick
  at a chosen time; an Arabic pass MUST check that sign-in, patient registration, booking, the visit, the invoice and
  the dashboard render right-to-left with no untranslated text.
- **FR-037**: A failing end-to-end step MUST keep its screenshots and trace with the run.

**Performance (D14, D15)**

- **FR-038**: A development-only command MUST generate the pilot-plus dataset of D15 in one organisation.
- **FR-039**: A timing script MUST measure the busiest reads (patient search, calendar day, *Today* board, patient hub,
  invoice list, audit-log list, dashboard) uncached on that dataset and report the 95th percentile against the D14
  budgets; every read over budget MUST be fixed in this feature.
- **FR-040**: The client's first download MUST stay within the budget fixed in the plan; the build MUST report the size
  and the pipeline MUST fail above it.

**Client error states (D17)**

- **FR-041**: The client MUST show, in the user's language: a *No connection* bar while offline; a *Service restarting*
  state on 502/503/504 or no answer, retrying **reads** automatically with increasing waits and never repeating a
  **save** automatically (the user saves again); the waiting time on 429; the reference and the support contact on
  unexpected errors.
- **FR-042**: In every state of FR-041 the values typed into an open form MUST be kept.

**Patient import (§7, §15, §20, D21, D22)**

- **FR-043**: The system MUST add a *Patients Import* permission granted by default to Owner and Admin only, enforced by
  the API and reflected in the interface.
- **FR-044**: Holders MUST be able to download an import template (CSV and Excel) with bilingual column headings, an
  example row and the expected formats.
- **FR-045**: Holders MUST be able to upload a CSV (UTF-8, with or without byte-order mark) or Excel file of up to
  10,000 rows and 5 MB into a chosen branch; other encodings MUST be refused with a bilingual message; a holder MUST
  be limited to 10 previews an hour.
- **FR-046**: The preview MUST validate every row with the registration rules of §7 (required: English first and last
  name, phone; phone canonicalised with the branch country; the optional fields of D21; a date of birth or gender that
  is present must be valid, one that is missing marks the row *Ready — incomplete*), and sort every row into exactly
  one of *Ready*, *Possible duplicate* (matching an existing patient or another row of the file by canonical phone
  with the same first and last name, by national id, or by name with date of birth — showing the match) or *Refused*
  (with a reason per row), with counts; refused rows MUST be downloadable with a reason column.
- **FR-047**: Applying MUST create the *Ready* rows and the possible duplicates the holder ticked, as patients of the
  chosen branch with new patient numbers, the previous file number kept, no marketing consent, and an audit entry per
  patient plus one for the import; it MUST re-check duplicates at apply time and report created, skipped and refused
  counts.
- **FR-048**: The previous file number MUST be stored on the patient, shown on the profile and found by patient search
  (§7 rule 14).
- **FR-048a**: A patient without a date of birth or gender MUST be shown as *Incomplete* (profile header, patient list,
  booking and check-in) with a one-click *Complete details* action; the edit form MUST ask for the missing fields
  without blocking the save of other changes; once both are filled the mark disappears. Their age MUST be shown as
  *Unknown* (never guessed) and age or birth-month segment conditions MUST NOT match them.
- **FR-049**: An applied import MUST be undoable by a holder within 30 days: patients with no appointment, visit,
  invoice, payment, document, message or edit since the import are removed; the others are kept and listed with the
  reason; the undo is audited.
- **FR-050**: The file MUST be read in the browser and never stored; the checked rows kept on the import MUST be
  removed when the import is applied or discarded (only counts remain), and a preview not applied within 24 hours
  MUST be discarded automatically.
- **FR-051**: Imported patients MUST NOT be counted as new registrations in the dashboard and reports (they are counted
  as *Imported* in the patient report), and their first completed visit after the import MUST count as *returning*.
- **FR-052**: Imported text MUST be stored as plain text: values starting with `=`, `+`, `-` or `@` are never evaluated
  and are written back with the formula guard in any file the system produces.

**Demo clinic (D18)**

- **FR-053**: One command MUST create the demo organisation of D18 with staff in every system role (passwords from the
  operator), fictional bilingual data and the log-only message channel; a re-run MUST NOT duplicate anything; `--reset`
  MUST rebuild only the demo organisation; it MUST refuse production.

**Help and support (D19, D23)**

- **FR-054**: A *Help* entry MUST be reachable in one click from every signed-in screen and open the guide on the
  reader's roles and language, with the current screen's topic first.
- **FR-055**: The guide MUST contain a task page for every §22 step performed by each system role, in English and
  Arabic, with numbered steps naming the controls to use, plus how to report a problem.
- **FR-056**: The operator MUST be able to configure a support contact (phone, WhatsApp, e-mail), shown in *Help* and on
  unexpected-error messages; with none configured the line is hidden.

**Operations documents (D10, D11, D23)**

- **FR-057**: The repository MUST contain: a deployment guide, a go-live checklist (with hosting decision D3, secrets,
  address and certificate, first Owner, backups verified, restore drill, monitoring, support contact, clinic set-up and
  patient import), a first-day clinic set-up guide, a support and bug-intake procedure, an incident-response runbook
  (contain, assess, restore, notify, post-mortem), a backup and restore-drill procedure, a release and rollback
  procedure, and the pilot exit criteria of D23.

**Language and conventions**

- **FR-058**: Every new message, screen, template heading, guide page and maintenance page MUST exist in English and
  Arabic, and the interface MUST mirror correctly in Arabic.
- **FR-059**: No clinical, billing, messaging or reporting behaviour MUST change other than FR-051.

### Key Entities *(include if feature involves data)*

- **Patient import**: one upload by a holder of *Patients Import* — organisation, branch, file name, row counts by
  group (ready, possible duplicate, refused, created, skipped), status (*previewed*, *applied*, *discarded*, *undone*),
  who uploaded, applied and undid it, and when; the checked rows are kept only until it is applied or discarded (the file itself is never stored).
- **Patient** (extended): *previous file number* (the clinic's old number, searchable) and a link to the import that
  created it (drives the undo and the report counts). *Incomplete* is not stored: it is shown whenever the date of
  birth or gender is missing.
- **Session** (changed transport, no new data): the 005 refresh token, now carried in a protected cookie, with a short
  grace record of its rotation.
- **Request reference**: the identifier carried by every response, log line and error report.
- **Backup**: an encrypted database snapshot (hourly or daily) with its time, size and retention class, kept outside
  the system's database.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All 23 steps of the §22 critical path pass automatically on every change, in English, with the Arabic
  pass finding zero untranslated strings on the main screens.
- **SC-002**: Zero Critical or High findings remain open in the security review at the end of the feature.
- **SC-003**: No session token is readable by page scripts in any browser storage after sign-in, reload or refresh.
- **SC-004**: A deactivated user loses access on their very next request, on every device.
- **SC-005**: From one address, the 21st failed sign-in within 15 minutes is refused, while every staff member behind one address
  can sign in during the same minute (successful sign-ins never count).
- **SC-006**: Across two organisations, zero cached answers are ever served to the wrong organisation in the isolation
  tests.
- **SC-007**: On the pilot-plus dataset and the reference server, 95% of calls of every busiest read meet its budget
  (500 ms; dashboard 1 s), and the first screen after sign-in is usable within 3 s on a 10 Mbit/s connection.
- **SC-008**: A person who has never seen the system goes from an empty server to a working clinic over HTTPS by
  following the deployment guide, in under 2 hours.
- **SC-009**: A restore drill rebuilds the system from the latest backup in under 4 hours with matching record counts,
  and backups lose at most 1 hour of data on a single server (15 minutes with a managed database).
- **SC-010**: An Admin imports 1,000 patients from the clinic's spreadsheet — upload, preview, fix, apply — in under
  15 minutes, with every refused row given a reason.
- **SC-011**: Every staff member can find the help page for any critical-path step of their role in at most 2 clicks.
- **SC-012**: In every connection-loss, restart, rate-limit and unexpected-error state, zero typed form values are lost.
- **SC-013**: The pilot clinic completes five consecutive working days in production with no Critical or High defect
  open, backups verified daily and one restore drill done (owner's pilot; D23).

## Assumptions

- The pilot is one organisation with one branch; the security baseline is built so a second organisation is safe once
  027's tenancy items land, but onboarding a second clinic is not part of 026.
- The owner provides a domain, a server (or managed services) in the region chosen under decision D3, storage in a
  separate account for backups, and an e-mail account for password resets; the system needs nothing
  provider-specific.
- Staff use current versions of Chrome, Edge, Safari or Firefox on desktop computers or tablets; cookies are allowed
  for the clinic's address.
- The repository stays on GitHub; the pipeline runs on GitHub's hosted runners.
- Message channels stay as configured by 023 (log channel until the owner's WhatsApp/SMS/e-mail accounts exist).
- The guide's screenshots are added after the owner's walk; text-only pages satisfy FR-055.
- The pilot clinic's patient list is a spreadsheet or an export from another system that can be saved as CSV or Excel
  with one patient per row.
- No live users exist before go-live, so moving the session to a cookie needs no migration of existing sessions.
