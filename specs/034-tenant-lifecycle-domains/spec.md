# Feature Specification: Tenant Data Lifecycle and Domains

**Feature Branch**: `034-tenant-lifecycle-domains`

**Created**: 2026-10-20

**Status**: Draft

**Input**: User description: "Tenant data lifecycle and domains — implements MVP Spec §25 part 4 (new; amendment v1.30 —
v1.29 is taken by the project-audit fixes): whole-tenant export (the organisation's records as JSON plus CSV per table,
plus every stored file under the organisation's storage keys) built as a background job and delivered to the clinic
Owner by a short-lived, single-organisation download link, with the console able to request one for a tenant (platform
owner, step-up); scheduled tenant deletion only for a cancelled clinic, after the contractual retention period
(placeholder until the legal decision D10 — flagged), requiring the Owner's typed confirmation and the platform owner's
step-up, cancellable until it runs, executed by a daily job that removes the clinic's content and files and keeps a
tombstone organisation because audit logs are immutable (spec §17) and reference it; PDPL data-subject requests
(access, correction, erasure, objection) recorded per tenant with status and dates, erasure constrained by
medical-record retention; documented backups and a quarterly restore drill checklist. And §5 (organisation slug made
editable and unique; tenant subdomains `<slug>.<domain>` and verified custom domains (DNS TXT verification, automatic
TLS through Caddy on-demand TLS with an `ask` endpoint that only answers for verified domains — Enterprise plan
placeholder D9 flagged); the clinic app on a tenant host shows the clinic's name and logo on sign-in; the host never
grants access — after sign-in a token whose organisation differs from the host's is sent to the right host; CORS
allowlist and e-mail links resolved per tenant domain). Covers phases.md Phase 10 'Tenant export', 'Tenant deletion',
'Tenant domains'. Every export, deletion step and domain change is audited in the platform audit log and the clinic's
audit log; export and deletion respect row-level security (bypass client only where allow-listed); every route guarded
(Owner, or platform owner with step-up); every string in English and Arabic."

## Placeholders pending the owner

| Decision | Built now | Pending |
|---|---|---|
| D10 — retention before deletion | A configurable minimum retention period after cancellation (default 90 days) before a deletion may run; the console shows it as a placeholder | Legal review of medical-record retention (Saudi PDPL and health-sector rules) — may lengthen the period or require handing records over instead of deleting them |
| D9 — custom domains on which plans | Custom domains offered to plans that include the *custom domain* feature (the Enterprise placeholder plan only) | Owner decides which plans include it |
| D12 — brand and base domain | Subdomains under the configured base domain (`app.example.com` placeholder in examples) | Real brand and domain |
| Data-subject request deadline | 30 days from receipt, shown as the due date | Legal confirmation of the deadline and extensions |

## Clarifications

### Session 2026-10-20

Auto-answered after checking the facts online (owner rule: pick the recommendation once best practice and edge cases are
verified); listed for the owner's review.

- Q: How does someone who signs in on the wrong clinic's address reach their own clinic without signing in twice? → A: A
  one-time hand-over: the sign-in on the wrong address issues a single-use code valid 60 seconds and bound to the target
  address; the target address exchanges it for a session and the code is then void. No session is ever created on the
  wrong address.
- Q: What deadline applies to a data-subject request and can it be extended? → A: 30 days from receipt (Saudi PDPL
  Implementing Regulations), extendable once by 30 more days with a recorded reason and the new date shown; SDAIA's
  draft amendments (2026) would treat an unanswered request as rejected, so overdue requests are flagged daily.
- Q: What protects a clinic from losing records it must keep, given no confirmed medical-record retention rule? → A: The
  retention period stays a configurable placeholder (default 90 days after cancellation, D10), and the Owner's
  confirmation also requires either a downloaded export or an explicit statement that the clinic holds its records
  elsewhere; the clinic remains responsible for keeping medical records for the legal period.
- Q: Who in the clinic may request a whole-clinic export? → A: Owners only — it contains every patient's data; Admins
  keep the existing per-patient and cohort exports.
- Q: How long do former address names redirect? → A: For as long as they stay reserved, which is permanently — a former
  name is never given to another clinic, so redirecting it is always safe.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — The Owner takes all the clinic's data (Priority: P1)

A clinic Owner wants a complete copy of everything the clinic has stored — to keep, to move to another system, or
because the clinic is closing. From the clinic app they ask for a full export; it is prepared in the background, and
when it is ready they receive a notice with a download link that only they can use, for a short time.

**Why this priority**: data portability is the clinic's right and the precondition for any deletion; it is also the
answer to "can we leave?" during sales.

**Independent Test**: as the Owner of a clinic with patients, visits, invoices and documents, request an export, wait
for the notice, download it, and find every record and file of the clinic — and nothing of any other clinic.

**Acceptance Scenarios**:

1. **Given** an Owner on *Clinic data*, **When** they request a full export, **Then** it is queued, shown as *Preparing*,
   and they can keep working.
2. **Given** the export finished, **When** the Owner opens the notice (bell and e-mail), **Then** a download link valid
   for 24 hours gives one archive with every table as JSON and CSV, every stored file, and a manifest of counts.
3. **Given** a link, **When** anyone other than a signed-in Owner of that clinic uses it, or it has expired, **Then** the
   download is refused.
4. **Given** a suspended or cancelled clinic, **When** its Owner requests an export, **Then** it works as for an active
   clinic.
5. **Given** an export already preparing, **When** the Owner asks again, **Then** they are told one is in progress.

---

### User Story 2 — The operator prepares an export for a leaving clinic (Priority: P1)

At the end of a contract the platform owner can start the same export for a clinic from the console, without ever
seeing its content: the link goes to the clinic's Owner.

**Why this priority**: contracts end on the operator's side too; the clinic must receive its data even if no one there
thinks to ask.

**Independent Test**: from the console, a platform owner (after the second-factor check) requests an export for a
clinic; the clinic's Owner receives the notice and link; the console shows only the status, size and dates.

**Acceptance Scenarios**:

1. **Given** a platform owner on a clinic's *Data* tab, **When** they request an export and pass the step-up check,
   **Then** it is prepared and the clinic's Owner is notified with the link.
2. **Given** a support or viewer operator, **When** they open the *Data* tab, **Then** they see export history but
   cannot request one.
3. **Given** any operator, **When** an export exists, **Then** the console never offers its download.

---

### User Story 3 — A cancelled clinic is deleted after the retention period (Priority: P1)

When a cancelled clinic will not return, its content is removed for good — but only after the retention period, only
with the Owner's explicit confirmation and the platform owner's second-factor check, and with time to change one's mind.

**Why this priority**: keeping health data longer than needed is a legal risk; deleting it too early or by mistake is
worse. Both sides must agree and the rules must be enforced by the system.

**Independent Test**: cancel a clinic, schedule its deletion from the console for a date after the retention period,
confirm it as the Owner by typing the clinic's address name, run the daily job on that date, and find the clinic's
patients, records and files gone, its audit history still present, and the organisation kept as a deleted placeholder.

**Acceptance Scenarios**:

1. **Given** an active, trialing, past-due or suspended clinic, **When** an operator tries to schedule a deletion,
   **Then** it is refused: only a cancelled clinic can be scheduled.
2. **Given** a cancelled clinic, **When** the platform owner schedules a date earlier than cancellation + retention
   period, **Then** it is refused with the earliest allowed date.
3. **Given** a scheduled deletion, **When** the clinic's Owner has not confirmed it, **Then** it does not run on its
   date; it waits and the console shows *Waiting for the Owner's confirmation*.
4. **Given** the Owner opens the deletion notice, **When** they type the clinic's address name, confirm they have a copy
   (a downloaded export, or records kept elsewhere) and confirm, **Then** the deletion is confirmed; reminders follow 30, 7 and 1 days before the date, each offering a final export.
5. **Given** a scheduled or confirmed deletion, **When** the platform owner cancels it or the clinic is reactivated,
   **Then** it never runs.
6. **Given** the date arrives with both confirmations, **When** the daily job runs, **Then** every content record and
   stored file of the clinic is removed, staff accounts are closed and their personal details cleared, and the clinic
   remains only as a *deleted* placeholder with its name replaced, its address name reserved and its audit history
   intact; a deletion record with counts is kept.

---

### User Story 4 — The clinic records patients' data requests (Priority: P2)

Under the data-protection law a patient may ask a clinic to see, correct or erase their data, or object to a use of it.
The Owner or an Admin records each request, tracks it to a decision within the deadline, and can show the history.

**Why this priority**: the clinic is the data controller and must answer these requests; a written trail protects it.

**Independent Test**: record an erasure request for a patient, see its due date, move it to *Refused* with the reason
"medical-record retention", and find it in the list with every date and who acted.

**Acceptance Scenarios**:

1. **Given** an Owner or Admin on *Data requests*, **When** they record a request (patient, type, how it arrived, date
   received, notes), **Then** it is listed as *Received* with a due date 30 days later.
2. **Given** an open request, **When** it is moved to *In progress*, *Completed* or *Refused* (a reason required for
   refused), **Then** each change is dated and attributed.
3. **Given** an erasure request, **When** it is decided, **Then** the screen states that medical records are kept for
   the retention period and offers *Refuse — retention* or *Complete* (when only non-medical data was asked for).
4. **Given** a request near its due date, **When** it is still open 7 days before, **Then** Owners and Admins are
   reminded; when overdue, it is flagged.
5. **Given** an access request, **When** it is handled, **Then** the screen links to the existing per-patient export.

---

### User Story 5 — The clinic has its own address (Priority: P2)

Each clinic can be reached at its own address (`<address-name>.<domain>`), whose sign-in page shows the clinic's name
and logo. The address never decides who can see what: after sign-in, someone who belongs to another clinic is sent to
that clinic's address. E-mails from the clinic link to its own address.

**Why this priority**: a branded address builds trust for patients and staff and prepares custom domains.

**Independent Test**: open the clinic's subdomain and see its name and logo on sign-in; sign in as a member of another
clinic there and land on your own clinic's address; ask for a password reset and receive a link to your clinic's address.

**Acceptance Scenarios**:

1. **Given** a clinic with address name `smile-riyadh`, **When** someone opens `smile-riyadh.<domain>`, **Then** the
   sign-in page shows the clinic's name (in the page language) and logo.
2. **Given** a member of clinic B signs in on clinic A's address, **When** sign-in succeeds, **Then** they are sent to
   clinic B's address and nothing of clinic A is shown.
3. **Given** an unknown or deleted address name, **When** it is opened, **Then** a neutral page links to the main
   sign-in.
4. **Given** the Owner changes the address name, **When** the new name is free and valid, **Then** it takes effect and
   the old name keeps redirecting to the new one; the old name is never given to another clinic.
5. **Given** any clinic e-mail (password reset, invitation, notices), **When** it is sent, **Then** its links use the
   clinic's address.
6. **Given** the main address, **When** anyone signs in there, **Then** it keeps working as today.

---

### User Story 6 — An Enterprise clinic uses its own domain (Priority: P3)

A clinic on a plan with custom domains connects its own domain (for example `app.smiledental.com`): it adds the DNS
records shown, the system verifies ownership, and a secure certificate is obtained automatically; the domain then
behaves like the clinic's subdomain.

**Why this priority**: valued by larger clinics and groups, but few clinics need it at first.

**Independent Test**: on a plan with the feature, add a domain, publish the shown records, verify, and open the domain
over a secure connection to the clinic's sign-in page; a domain not verified never gets a certificate.

**Acceptance Scenarios**:

1. **Given** an Owner on a plan without custom domains, **When** they open *Address and domains*, **Then** custom
   domains are shown as not included in the plan.
2. **Given** an Owner on a plan with them, **When** they add a domain, **Then** they see the two DNS records to create
   (pointing record and verification text record) and the status *Waiting for verification*.
3. **Given** the records are published, **When** verification runs (on demand or automatically), **Then** the domain
   becomes *Verified*, then *Active* once its certificate is in place.
4. **Given** an unverified, removed or disabled domain, **When** a certificate is requested for it, **Then** it is
   refused.
5. **Given** a domain already used by another clinic, **When** it is added, **Then** it is refused.
6. **Given** the platform owner, **When** they disable a clinic's domain from the console, **Then** it stops serving at
   once.

---

### User Story 7 — The operator proves backups can be restored (Priority: P3)

The platform owner follows a documented backup and restore procedure and records each quarterly restore drill; the
console warns when the last successful drill is older than a quarter.

**Why this priority**: a backup never restored is not a backup; regulators and clinics ask for evidence.

**Independent Test**: record a drill (date, duration, result, notes) in the console and see the health page show it;
move the clock past 90 days and see the warning.

**Acceptance Scenarios**:

1. **Given** a platform owner on *Health*, **When** they record a restore drill, **Then** it is listed with who recorded
   it and the health page shows the last successful drill.
2. **Given** no successful drill in the last 90 days, **When** an operator opens *Health*, **Then** a warning is shown.

---

### Edge Cases

- An export of a very large clinic (thousands of patients, gigabytes of files) completes in the background without
  holding up the clinic; progress is visible; a failure marks it *Failed* with a retry, never a partial link.
- A file listed in the records but missing from storage is reported in the manifest instead of failing the export.
- An export link is opened after the clinic was deleted: refused; the archive itself is removed with the clinic.
- Export archives are removed 7 days after they are ready; the link stops working at 24 hours.
- A deletion's date passes while the platform is down: the next daily run executes it.
- A clinic is reactivated after the Owner confirmed a deletion: the deletion is cancelled and both sides are told.
- A deletion fails part-way: it is retried on the next run from where it stopped; the clinic stays cancelled meanwhile.
- The Owner of a cancelled clinic can still sign in to export and to confirm or decline the deletion.
- Address names: lowercase letters, digits and hyphens, 3–40 characters, not starting or ending with a hyphen, not a
  reserved word (app, admin, www, api, mail, …); changes limited to avoid churn (at most once a day).
- A custom domain's DNS records disappear later: re-verification fails three times in a row → the domain is disabled
  and the Owner told.
- A data-subject request for a patient who is later deleted keeps its record with the patient's file number only.
- Two operators schedule or cancel the same deletion at once: the last confirmed action wins; both are audited.

## Requirements *(mandatory)*

### Functional Requirements

**Tenant export**

- **FR-001**: An Owner (not an Admin) MUST be able to request a full export of their clinic from the clinic app; a platform owner
  MUST be able to request one for any clinic from the console after the step-up check.
- **FR-002**: An export MUST contain every record of the clinic in every data area, as JSON and as CSV per area, every
  stored file of the clinic, and a manifest (areas, record counts, file count and sizes, files missing from storage,
  generated-at time, format version) with a short bilingual readme.
- **FR-003**: An export MUST contain only the requesting clinic's data; records shared by the platform (plans, the
  specialty registry) appear only as references.
- **FR-004**: Exports MUST be prepared in the background with visible status (*Queued*, *Preparing*, *Ready*,
  *Failed*, *Expired*) and progress; only one export per clinic may be queued or preparing at a time.
- **FR-005**: When an export is ready, the clinic's Owners MUST be notified in the app and by e-mail with a download
  link valid for 24 hours, usable only by a signed-in Owner of that clinic; downloads MUST be recorded.
- **FR-006**: Export archives MUST be removed 7 days after they become ready, and at once when the clinic is deleted.
- **FR-007**: Exports MUST be allowed in every clinic status, including suspended and cancelled (for the Owner).
- **FR-008**: Operators MUST never be able to download an export; the console shows status, size, dates and who asked.
- **FR-009**: An Owner MAY request at most 3 exports in 24 hours.

**Tenant deletion**

- **FR-010**: Only a cancelled clinic MAY be scheduled for deletion, only by a platform owner after the step-up check,
  and only for a date on or after cancellation + the retention period (configurable, default 90 days, placeholder D10).
- **FR-011**: A scheduled deletion MUST also be confirmed by an Owner of the clinic, who types the clinic's address name and
  either has downloaded an export or states that the clinic holds its records elsewhere; without that confirmation it
  MUST NOT run.
- **FR-012**: A deletion MUST be cancellable by a platform owner (step-up) until it runs, and MUST be cancelled
  automatically when the clinic is reactivated; the Owner MAY withdraw their confirmation until it runs.
- **FR-013**: Owners MUST be reminded 30, 7 and 1 days before the date, each reminder offering a final export.
- **FR-014**: A daily job MUST execute due, confirmed deletions: remove every content record and stored file of the
  clinic, close staff accounts and clear their personal details, remove the clinic's domains and export archives, and
  keep the organisation as a *deleted* placeholder (name replaced, address name reserved, audit history and platform
  records kept).
- **FR-015**: Each deletion MUST leave a deletion record (when scheduled, confirmed, executed, by whom, and counts of
  what was removed) visible in the console; a failed run MUST resume on the next run.
- **FR-016**: After deletion, no sign-in, link, address or job MUST reach the clinic.

**Data-subject requests**

- **FR-017**: Owners and Admins MUST be able to record a data-subject request: patient (or a free-text requester when
  not a patient), type (access, correction, erasure, objection), how it arrived, date received, notes.
- **FR-018**: Each request MUST have a status (*Received*, *In progress*, *Completed*, *Refused*), a due date 30 days
  after receipt (extendable once by 30 days with a recorded reason), and a dated, attributed history; *Refused* MUST
  carry a reason.
- **FR-019**: Erasure requests MUST show that medical records are kept for the retention period and offer the decision
  *Refused — medical-record retention*; nothing is erased automatically by recording a request.
- **FR-020**: Open requests MUST remind Owners and Admins 7 days before the due date and be flagged when overdue.
- **FR-021**: Doctors, assistants, receptionists and accountants MUST NOT see data-subject requests.

**Tenant domains**

- **FR-022**: Each clinic MUST have a unique address name; the Owner MUST be able to change it (valid format, not
  reserved, not used now or before by another clinic), at most once a day; former names MUST redirect to the current
  one and never be given to another clinic.
- **FR-023**: Each clinic MUST be reachable at `<address name>.<base domain>`; its sign-in page MUST show the clinic's
  name in the page language and its logo; unknown or deleted names MUST show a neutral page linking to the main
  sign-in.
- **FR-024**: The address MUST never grant access: after sign-in (and on every session restore), when the signed-in
  person's clinic differs from the address's clinic, the app MUST send them to their own clinic's address through a
  single-use hand-over code valid 60 seconds and bound to that address — no session is created on the wrong address.
- **FR-025**: Links in every clinic e-mail MUST use the clinic's current address (custom domain when active, else the
  subdomain, else the main address).
- **FR-026**: Clinics on plans with the *custom domain* feature MUST be able to add domains, see the DNS records to
  create, verify ownership by a text record, and have a certificate obtained automatically once verified.
- **FR-027**: A certificate MUST be issued only for a verified, active domain of an active-for-sign-in clinic; a domain
  MUST be unique across clinics.
- **FR-028**: Verified domains MUST be re-checked daily; three failures in a row disable the domain and notify Owners.
- **FR-029**: The platform owner MUST be able to see and disable any clinic's domains from the console.
- **FR-030**: The set of allowed browser origins MUST follow the active clinic addresses, so the clinic app works from
  any of them and from no other site.

**Backups and drills**

- **FR-031**: The backup and restore procedure MUST be documented (what is backed up, how often, how long kept, how to
  restore one clinic's data from an export, the quarterly drill steps).
- **FR-032**: A platform owner MUST be able to record a restore drill (date, duration, result, notes); the console MUST
  show the last successful drill and warn when it is older than 90 days.

**Cross-cutting**

- **FR-033**: Every export request and download, every deletion step (schedule, confirm, withdraw, cancel, execute),
  every data-subject request change and every address or domain change MUST be recorded in the clinic's audit log
  (where the clinic still exists) and, when done by an operator, in the platform audit log.
- **FR-034**: Every new screen and message MUST exist in English and Arabic; every new action MUST be guarded (Owner,
  Owner/Admin for data requests, platform owner with step-up for operator actions).

### Key Entities

- **Tenant export**: one requested copy of a clinic's data — who asked (Owner or operator), status, progress, size,
  counts, archive location, link expiry, downloads.
- **Tenant deletion**: one scheduled deletion — clinic, date, retention end, scheduled by, Owner confirmation (who, when),
  cancellation, execution result and counts.
- **Data-subject request**: a clinic's record of a patient's request — patient or requester, type, channel, received,
  due, status, history, reason.
- **Clinic address**: the clinic's current address name and its former names (for redirects and reservation).
- **Tenant domain**: a custom domain of a clinic — host, verification token, status (pending, verified, active,
  disabled), last check and failures.
- **Restore drill**: one recorded drill — date, duration, result, notes, who.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An Owner gets a complete export of a pilot-size clinic (≈ 3,000 patients, ≈ 2 GB of files) in under 30
  minutes, with record counts matching the clinic's own totals.
- **SC-002**: In a two-clinic test, an export of one clinic contains zero records or files of the other.
- **SC-003**: No deletion runs without both the platform owner's scheduling and the Owner's confirmation, and none runs
  before the retention end — verified for every combination in tests.
- **SC-004**: After a deletion, zero content records and zero stored files of the clinic remain, and its audit history
  is fully readable.
- **SC-005**: 100% of data-subject requests show a due date; every overdue one is flagged within a day.
- **SC-006**: A member of one clinic who signs in on another clinic's address sees nothing of that clinic and reaches
  their own clinic's address in one step.
- **SC-007**: A verified custom domain serves the clinic over a secure connection within 10 minutes of verification;
  an unverified domain never receives a certificate.
- **SC-008**: Every operator action on exports, deletions and domains appears in the platform audit log.

## Assumptions

- The retention period before a deletion may run is configurable and defaults to 90 days after cancellation until the
  legal decision D10; if the law requires keeping medical records longer, the default changes, not the design.
- Exports are a single compressed archive; patients' files are copied as stored (no conversion).
- The operator never handles clinic content: exports always go to the clinic's Owners.
- Address names reuse the existing unique organisation slug (generated at creation); editing it is new.
- The main address keeps working for everyone; subdomains and custom domains are additions, never requirements.
- Certificates for subdomains come from one wildcard certificate; custom domains get per-domain certificates obtained
  on first visit after verification.
  > **Amended 2026-11-06 (DOC-02):** as built there is no wildcard certificate: in `EDGE_MODE=caddy` every clinic host (subdomain or custom domain) gets its certificate on demand on its first visit, only for hosts `GET /internal/tls-ask` approves (`deploy/modes/caddy.caddy:6-20`; `docs/operations/go-live-checklist.md:151-152`). A wildcard DNS-01 certificate remains an optional alternative; in proxy mode the front proxy owns certificates.
- Restore drills are recorded, not automated; the restore itself uses the existing backup tooling (026).
- Data-subject requests about leads and site visitors stay with the existing lead tools (028); this feature covers
  requests to clinics about patients.
