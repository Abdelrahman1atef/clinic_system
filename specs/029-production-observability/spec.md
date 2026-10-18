# Feature Specification: Production Observability

**Feature Branch**: `029-production-observability`

**Created**: 2026-10-18

**Status**: Draft

**Input**: User description: "Production observability — implements the 'audit first, then close the gaps' version of
docs/production_logging_playbook_extracted.md on top of 026's observability baseline; amends MVP Spec §17 (operational logs vs
audit logs), §22 (reliability criteria) and App. B (new environment variables); covers phases.md Phase 8b. Stories in build
order: (1) gap audit, (2) log schema completion, (3) coverage of jobs, outbound calls and security events, (4) safety incl. no
patient data, (5) self-hosted central log store as a compose profile, (6) day-one alerts, dashboard, saved searches, retention,
(7) the 60-second acceptance test and the logging runbook. Owner decision 2026-10-18: self-hosted log stack, no managed
third-party log service. Out of scope: tracing, SIEM, switching the logging library, shipping clinic data to third parties."

## Context

Feature 026 (pilot readiness) already gives the API structured, redacted log lines with a per-request reference, one access
line per request, error tracking with a short reference shown to the user, and immutable audit logs (clinic §17, platform
§25 P29). What is missing is mostly *operational*: logs live only in each container's output, nobody is alerted when errors
spike or the API goes quiet, several kinds of work (background jobs, calls to WhatsApp / e-mail / storage, security events) are
logged unevenly or not at all, and a first look at the code shows a few places where personal data or secrets can still reach a
log line. This feature closes those gaps so that, before the public site brings real traffic, an operator can answer "what
happened to this request?" in under a minute and is told about trouble before a clinic calls.

Two kinds of record stay distinct (amends §17):

- **Audit logs** (existing, unchanged): who changed what, kept in the database, immutable, shown in the clinic and platform
  audit screens, retained by the clinic's rules.
- **Operational logs** (this feature): how the system behaved — requests, jobs, outbound calls, errors, security signals —
  for operators only, never shown to clinics, short-lived (30 days by default), and never carrying patient health data,
  patient names or secrets.

## Clarifications

### Session 2026-10-18

Answers chosen by the agent on the owner's instruction to proceed without stopping, after checking current practice
(Grafana hardening guidance, GDPR Recital 49 / Breyer on IP addresses in logs, log-pipeline canary practice).

- Q: Who may sign in to the log search screen, and how? → A: Personal accounts only — the platform owner as administrator,
  other operators read-only — behind the operator address allow-list at the reverse proxy; default administrator password
  replaced at first start, self sign-up off, never publicly reachable. A shared account is not allowed. (Single sign-on from the
  operator console is a later option.)
- Q: Should operational logs keep the caller's full network address? → A: Yes, the full address, only within the hot retention
  window (30 days default), as a documented security necessity (brute-force detection per address needs it); it is never
  shown outside the operator search screen.
- Q: How is "the pipeline works" proven in production, and how is "logs stopped" told apart from a quiet night? → A: The API
  writes a tagged heartbeat line every minute and the "logs stopped" alert watches the heartbeat, not traffic; and the
  platform owner can run an on-demand drill from production (owner only, with step-up) that writes a clearly tagged test
  error and reports its reference. Heartbeat and drill lines are excluded from error-rate and dashboard figures.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Recorded gap audit (Priority: P1)

The platform owner reads one document that lists every item of the logging playbook's production-readiness checklist
(structure, levels, coverage, safety, centralisation, operations, final acceptance test), says for each whether the system
already meets it, shows the evidence (where it is done, or the gap found), and states what this feature will and will not
change. Items already met are explicitly *not* rebuilt.

**Why this priority**: Everything else is scoped by it; without it the feature risks redoing 026's work or missing a leak.

**Independent Test**: Open the audit; every checklist item appears exactly once with a status (met / partly met / missing /
not applicable), evidence and a decision; every "missing" or "partly met" item maps to a requirement below.

**Acceptance Scenarios**:

1. **Given** the playbook checklist, **When** the owner reads the audit, **Then** each item has a status, evidence and a
   decision, and the items already met name the existing mechanism (e.g. "request reference on every line — 026").
2. **Given** a leak found in the audit (e.g. a log line carrying a message recipient or e-mail text), **When** the owner
   reads the decision, **Then** it names the requirement that removes it.

---

### User Story 2 - Every log line is complete and traceable (Priority: P1)

An operator looking at any log line can tell which service and which release wrote it, in which environment, when (UTC, to
the millisecond), at what level, for which request reference, and — once the caller is signed in — for which user and which
clinic. Business and security events carry a stable dotted name (for example `auth.login.failed`, `job.failed`) so they can
be counted and alerted on. The reference the user sees in an error message is the same one the reverse proxy, the API and the
response header carry. The amount of detail is set per environment without a code change.

**Why this priority**: It is what makes a single request findable and countable; the store and the alerts are useless without it.

**Independent Test**: Make a signed-in request through the reverse proxy; every line it produced (proxy access line, API
access line, any application line, any error line) carries the same reference, the service, environment, release version,
UTC timestamp with milliseconds and the user and clinic identifiers; the response header returns that reference.

**Acceptance Scenarios**:

1. **Given** a request arriving through the reverse proxy, **When** the API handles it, **Then** the API's lines, the response
   header and the proxy's access line all carry the same reference; a reference sent by the browser is ignored, and a
   well-formed one set by a trusted proxy hop is reused.
2. **Given** a request arriving with a missing, overlong or malformed reference, **When** the API handles it, **Then** the API
   replaces it with a fresh reference (the bad value is never logged as-is).
3. **Given** a signed-in user, **When** any line is written during their request, **Then** it carries their user id and
   clinic id; a platform operator's request carries the operator id instead, and a support-session request is marked as such.
4. **Given** the detail setting is "info" in production and "debug" locally, **When** the API starts, **Then** debug lines
   appear only where debug is set.
5. **Given** an error that is not handled anywhere (a crash or an unhandled promise rejection), **When** it happens, **Then**
   exactly one error line with the stack is written, and a crash still stops the process so it is restarted.
6. **Given** an error handled by the request error handler, **When** it is logged, **Then** it is logged once there — not
   again by the code that threw it.

---

### User Story 3 - Background work, outbound calls and security events are visible (Priority: P2)

An operator can see, for every background job (audit writes, patient messages, campaigns, communication automations, patient
imports, trials, usage, billing), when a run started, whether it succeeded, failed or will be retried, how long it took and
for which clinic. Every call to an outside service (WhatsApp, SMS gateway, e-mail, file storage) leaves a line with the
service called, the outcome, how long it took and the error class on failure — never the content. Security-relevant events
(sign-in success and failure, sign-out, second-factor checks, permission refusals, role and permission changes, support
sessions starting and ending, platform operator actions, rate-limit hits, session reuse detection) appear as named events.

**Why this priority**: These are where the pilot's real failures will be (a message provider down, a job stuck, someone
guessing passwords); they feed the alerts of Story 6.

**Independent Test**: Run each job once (with a forced failure for one), send a message through a stubbed provider that
fails, sign in wrongly three times and be refused a permission; every one of these leaves the named event with duration and
outcome, and none leaves message text, recipient addresses or file contents.

**Acceptance Scenarios**:

1. **Given** a job run, **When** it starts and ends, **Then** there is a `job.started` and a `job.succeeded` or `job.failed`
   line with the queue, job kind, attempt number, clinic (when one), and duration; a retry is visible as such.
2. **Given** an outbound call that times out, **When** it fails, **Then** one line names the target service, the outcome
   `timeout`, the duration and the error class, and no message body, phone number, e-mail address or file name.
3. **Given** a failed sign-in, **When** it is refused, **Then** an `auth.login.failed` event carries the reason class
   (unknown account / wrong password / locked / factor failed) and the caller's address, never the typed e-mail or password.
4. **Given** a rate limit is hit, **When** the request is refused, **Then** a `rate_limit.hit` event names the bucket.

---

### User Story 4 - Logs never carry secrets or patient data (Priority: P1)

The owner can rely on operational logs carrying no secret (passwords, tokens, cookies, authorisation headers, one-time
codes, recovery codes, support hand-off codes, authenticator secrets, provider credentials, card data) and no patient data
beyond the patient's internal id — no names, phone numbers, e-mail addresses, national ids, clinical text, message content.
Request and response bodies are not logged by default. User-typed text never becomes part of a log message; it can only appear
as a separate, length-limited, escaped field, and only where an allow-list permits it. Automated checks fail the build when a
logging call would break these rules.

**Why this priority**: Health data in logs is a privacy breach that no amount of observability justifies; the audit already
found places where it can happen.

**Independent Test**: The safety suite feeds every known sensitive field name and value pattern through the logger and
asserts it is masked; a code scan fails on a logging call that passes a patient record, a request body or concatenated user
input; a log-injection attempt (newlines, fake JSON) stays inside one escaped field.

**Acceptance Scenarios**:

1. **Given** a logging call that passes a field named like a secret or personal attribute (any case, any nesting), **When**
   the line is written, **Then** the value is masked.
2. **Given** a logging call that passes a whole patient (or a patient's name, phone or clinical text), **When** the safety
   checks run, **Then** they fail and name the call.
3. **Given** an unhandled request error, **When** it is logged, **Then** the line carries method, path without query,
   status, error class and stack — not the request body, query values or headers.
4. **Given** the development message driver or the "e-mail not configured" fallback, **When** a message would be logged,
   **Then** only its id, channel and length appear — never the recipient, subject or text (a reset link is never logged).
5. **Given** user input containing a line break and text that looks like another log line, **When** it is logged as a field,
   **Then** it stays one escaped value in one line.

---

### User Story 5 - All logs in one searchable place (Priority: P1)

The operator opens one log search screen and finds the lines of every service of an environment (reverse proxy, API, workers,
backup job) together, searchable by reference, user, clinic, level and event, for the last 30 days by default. The stack runs
on the operator's own infrastructure next to the application, is optional (switched on as a separate profile), is reachable
only from the operator's allowed addresses with its own accounts, and keeps logs flowing through a short outage of the store
without losing them and without slowing the application.

**Why this priority**: The 60-second goal is impossible while logs are scattered across containers.

**Independent Test**: Start the stack with the profile, make requests, stop the store for ten minutes while making more
requests, restart it; every line from before, during and after the outage is searchable by reference; a request from a
non-allowed address to the search screen is refused.

**Acceptance Scenarios**:

1. **Given** the observability profile is on, **When** any service writes a line, **Then** it is searchable within one
   minute, labelled only by low-variety attributes (service, environment, level) with reference, user and clinic as
   searchable fields inside the line.
2. **Given** the store is down, **When** services keep logging, **Then** the collector buffers on disk and delivers the
   backlog when the store returns; the application's response times are unaffected.
3. **Given** a request to the search screen from an address outside the operator allow-list, **When** it arrives, **Then** it
   is refused; from an allowed address it requires a personal operator sign-in.
4. **Given** lines older than the retention setting, **When** retention runs, **Then** they are deleted.
5. **Given** the profile is off, **When** the application runs, **Then** it behaves exactly as today (logs to its own output).

---

### User Story 6 - Alerts, dashboard, saved searches and retention (Priority: P2)

The operator is told — through a notification channel the owner configures — when the error rate jumps (more than five times
its usual level over five minutes), when more than 2 % of requests fail with server errors over five minutes, when one address
fails to sign in more than ten times in five minutes, when the API writes nothing for ten minutes, and when calls to an
outside service keep failing. One dashboard shows request rate, error rate, response time (median and 95th percentile) and
the most frequent error types; saved searches open "this reference", "errors in the last hour" and "this clinic" in one click.

**Why this priority**: Turns logs from a forensic tool into an early warning; valuable once Stories 2–5 exist.

**Independent Test**: In a drill, trigger each alert condition with a script; each alert reaches the configured channel within
its window and clears when the condition ends; the dashboard panels show the drill's traffic.

**Acceptance Scenarios**:

1. **Given** the API is stopped for ten minutes, **When** the window passes, **Then** a "logs stopped" alert is delivered.
2. **Given** a burst of failed sign-ins from one address, **When** it exceeds the threshold, **Then** a security alert names
   the address and count, never a typed e-mail or password.
3. **Given** no notification channel is configured, **When** the stack starts, **Then** the runbook and the dashboard say so
   plainly and alerts are still visible in the alert list.

---

### User Story 7 - Proven in under 60 seconds, documented (Priority: P2)

The owner can verify readiness with the playbook's final test: take a reference from any response header (or from an error
message a clinic user reads out) and see that request's full story — every line, the user, the clinic, the timings and any
error — in under 60 seconds. A provided drill triggers a harmless test error and proves it reaches the store with its
reference. A logging runbook explains the line schema, the event catalogue, the settings, running the stack locally, the
redaction list, searching by reference and what to do when each alert fires.

**Why this priority**: It is the definition of done for the whole feature.

**Independent Test**: Follow the runbook on a fresh machine: start the stack, run the drill, find the drill's reference
within 60 seconds.

**Acceptance Scenarios**:

1. **Given** a reference read from an error message, **When** the operator pastes it into the saved "by reference" search,
   **Then** all lines of that request appear, ordered, with timings and the error.
2. **Given** the drill is run, **When** it finishes, **Then** it reports the reference and confirms the line was found in the
   store, or fails with the reason.
3. **Given** production, **When** the platform owner runs the drill from the console's Health page after step-up, **Then** a
   tagged test error is written with its reference shown to the owner; any other operator role cannot run it.

---

### Edge Cases

- **Proxy-supplied reference is hostile**: newline, very long, non-printable, or a value looking like another field — replaced
  with a fresh reference; never echoed into a log line or header.
- **Work outside a request** (job, scheduler tick, start-up, command-line tool): gets its own reference per run so its lines
  still group; scheduled work started by a request keeps a link to the originating reference where one exists.
- **Errors that echo data**: a database or provider error whose message contains a submitted value (e.g. a duplicate
  e-mail) is logged by its class/code with a scrubbed message, not the raw text.
- **Very large values** (a long stack, a huge array): truncated to a set length with a marker; a single line never exceeds a
  set size.
- **Logging loop / flood** (a bug writing thousands of lines a second): a daily volume budget per service raises an alert;
  health-check and static-file lines are dropped at the collector so they do not dominate volume.
- **Store full or down for long**: the disk buffer is size-capped; the logs-stopped alert fires after 10 minutes without a
  delivered heartbeat, long before the buffer rotates; only an outage left unattended past the rotation can lose the oldest
  buffered lines (documented); the application is never blocked.
- **Clock differences between containers**: lines are ordered by their own UTC timestamps; the store accepts slightly late lines.
- **Support-session and platform requests**: marked so an operator sees which lines came from a support session or the
  console; still no patient data.
- **Test runs**: logging stays silent under automated tests unless explicitly turned on, as today.
- **Development machines**: readable (non-JSON) output stays available locally; the JSON schema is the same when switched on.
- **Two clinics**: logs are operator-only; no clinic user can see any log line, so no clinic can see another clinic's data
  through logs.

## Requirements *(mandatory)*

### Functional Requirements

**Audit (Story 1)**

- **FR-001**: The feature MUST produce a recorded gap audit covering every item of the playbook's production-readiness checklist
  and final acceptance test, each with status, evidence and decision; items already met MUST NOT be rebuilt.

**Line schema (Story 2)**

- **FR-002**: Every operational log line from every service in staging and production MUST be one JSON object carrying at
  least: UTC ISO-8601 timestamp with milliseconds, level, message, service name, environment, release version (source revision),
  and — when known — request reference, user id, clinic id, operator id, support-session marker.
- **FR-003**: The release version MUST be fixed when the release is built and visible on every line and in the health
  response, so a line can be tied to the exact code that wrote it.
- **FR-004**: The level of detail MUST be set by configuration per environment (default "info" in production and staging,
  "debug" in development) without a code change.
- **FR-005**: Business and security events MUST carry a stable dotted event name from a published catalogue; the catalogue MUST
  be tested so that every event name used in code is listed and every listed name is used.
- **FR-006**: One reference MUST tie the reverse proxy's access line, every API line and the response header together: the
  API creates the short, read-aloud reference (as today) unless a well-formed one arrives from a trusted proxy hop; the reverse
  proxy MUST remove any reference a browser sends (a client cannot choose it) and MUST write the API's reference on its own
  access line.
- **FR-007**: After authentication, the user id and clinic id (or operator id) MUST be bound to the request so every later line
  carries them without each call passing them.
- **FR-008**: Unhandled exceptions MUST be logged once with the stack and then stop the process; unhandled promise
  rejections MUST be logged once with the stack; an error MUST be logged once, at the place that handles it.

**Coverage (Story 3)**

- **FR-009**: Every background job run MUST log start, success, failure and scheduled retry with queue, job kind, attempt,
  clinic (when one) and duration, through one shared mechanism rather than per-job code.
- **FR-010**: Every call to an outside service (WhatsApp, SMS gateway, e-mail, file storage, and any later provider) MUST log
  target service, operation, outcome (ok / error / timeout), duration and error class, and MUST NOT log content, recipients or
  file names.
- **FR-011**: The security events listed in Story 3 MUST be logged as named events with reason classes, without typed
  identifiers or secrets; existing audit records are not replaced by these events.

**Safety (Story 4)**

- **FR-012**: The masking list MUST cover at least: passwords, tokens, secrets, authorisation headers, cookies and set-cookie
  headers, card numbers and security codes, national ids, phone numbers, e-mail addresses, WhatsApp / provider credentials,
  authenticator secrets, recovery codes, one-time and hand-off codes, message bodies and recipients, and clinical text fields;
  each MUST have a test.
- **FR-013**: Request bodies, response bodies, query values and request headers MUST NOT be logged by default, including by
  the request error handler.
- **FR-014**: User-supplied text MUST never be concatenated into a log message; where an allow-listed field carries it, it
  MUST be length-limited and escaped so it cannot forge a line.
- **FR-015**: Patient data MUST NOT appear in operational logs beyond the patient's internal id; an automated check MUST fail on
  a logging call that passes a patient record or a patient-identifying field, and on the known leaks found by the audit
  (development message driver content and recipient, "e-mail not configured" fallback content).
- **FR-016**: A code scan in continuous integration MUST fail on direct console output in application code (outside
  command-line tools) and on logging calls that pass request bodies or headers.
- **FR-017**: Error messages from the database and outside providers MUST be logged by class and code with values scrubbed.

**Central store (Story 5)**

- **FR-018**: An optional deployment profile MUST provide a self-hosted log store, a collector reading every service's output,
  and a search-and-dashboard screen, deployable next to the existing stack without changing it when the profile is off.
- **FR-019**: The collector MUST buffer on disk with a size cap when the store is unreachable and deliver the backlog later;
  the application MUST never wait on logging.
- **FR-020**: Index labels MUST be limited to low-variety attributes (service, environment, level); references, user, clinic
  and event names MUST stay searchable fields within lines.
- **FR-021**: Log transport MUST stay on an internal network or be encrypted in transit; the store MUST NOT be reachable from
  the public internet; the search screen MUST be reachable only from the operator address allow-list and require a personal
  operator account (no shared or default password, self sign-up off); the platform owner administers it and every other
  operator account is read-only.
- **FR-021a**: Operational lines MAY carry the caller's full network address; it MUST be kept only within the hot retention
  window and MUST be documented in the runbook as a security necessity.
- **FR-022**: Hot retention MUST default to 30 days and be configurable (7–90 days); expired lines MUST be deleted
  automatically. Longer tiers (warm, cold archive) are out of scope; audit logs keep their own retention in the database.
- **FR-023**: Health-check and static-file access lines MUST be dropped or sampled at the collector; error lines MUST never be
  sampled.

**Alerts and views (Story 6)**

- **FR-024**: Alert rules MUST cover: error-rate spike (> 5× baseline over 5 minutes), server-error ratio (> 2 % over
  5 minutes), sign-in failure burst (> 10 per address in 5 minutes), API logs stopped (no heartbeat for 10 minutes — the API
  writes a tagged heartbeat line every minute so a quiet night never triggers it), outside service
  failing (repeated failures within 5 minutes), daily volume budget exceeded, and a process crash. The guard against losing
  buffered lines is the logs-stopped alert: it fires within 10 minutes of no delivery, long before the size-capped buffer
  rotates.
- **FR-025**: Alerts MUST go to a notification channel the owner configures (e-mail at minimum); alert text MUST name the
  condition, the service and a link to the matching saved search, and MUST NOT contain personal data.
- **FR-026**: A provided dashboard MUST show request rate, error rate, response time (median, 95th percentile) and top error
  types per service; saved searches MUST exist for "by reference", "errors in the last hour", "by clinic" and "by user".

**Proof and documentation (Story 7)**

- **FR-027**: A drill MUST trigger a harmless, clearly tagged test error through the normal request path — from a script in
  development and staging, and in production only by the platform owner from the operator console with step-up — and confirm,
  by querying the store, that the line arrived with its reference within 60 seconds. Heartbeat and drill lines MUST be
  excluded from error-rate alerts and dashboard figures.
- **FR-028**: An operations runbook MUST document the line schema, event catalogue, settings, local start of the stack, the
  masking list, searching by reference, each alert's meaning and first response, retention, and access management.
- **FR-029**: The MVP specification MUST be amended: §17 (operational logs vs audit logs, what each may contain), §22
  (reliability acceptance: the 60-second test and the alert drill) and App. B (new settings).
- **FR-030**: The clinic app MUST NOT change; the operator console changes only by the logging drill action on its Health page
  (FR-027); response time budgets (D14) MUST still hold with the new logging.

### Key Entities *(include if feature involves data)*

- **Log line**: one operational record — time, level, message, service, environment, version, reference, user / clinic /
  operator ids, event name, and event-specific fields (duration, outcome, queue, target service, error class). Not stored in
  the application database.
- **Event catalogue**: the published list of event names, each with its level, fields and meaning.
- **Masking list**: field names and value patterns that are always masked before a line leaves a service.
- **Alert rule**: condition, window, threshold, severity, notification channel, linked saved search.
- **Saved search / dashboard**: named, versioned views shipped with the deployment profile.
- **Gap audit entry**: checklist item, status, evidence, decision, linked requirement.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Given any reference taken from a response header or an error message, an operator sees all of that request's
  lines (with user, clinic, timings and any error) in under 60 seconds, in 10 out of 10 tries during the acceptance walk.
- **SC-002**: 100 % of operational lines sampled across all services during the walk carry the required fields of FR-002.
- **SC-003**: The safety suite finds zero secrets and zero patient-identifying values in the lines produced by a full run of the
  automated test suite and the walk.
- **SC-004**: Each day-one alert fires within its window plus 2 minutes during the drill, and clears when the condition ends.
- **SC-005**: During a 10-minute outage of the log store, zero lines are lost (all searchable after recovery) and request
  response times stay within the existing budgets.
- **SC-006**: Every checklist item of the playbook is accounted for in the audit, and every item marked missing at the start is
  met or explicitly deferred with a reason by the end.
- **SC-007**: Logging overhead keeps every D14 response-time budget (95th percentile) within its limit on the pilot-plus
  dataset.

## Assumptions

- **Owner decision (2026-10-18)**: self-hosted stack, no managed third-party log service — operational logs stay on the
  operator's own infrastructure and region; a managed destination may be added later as an optional extra output. The
  playbook's starter recommendation (Grafana Loki + Grafana + a collector such as Grafana Alloy) is the intended tooling; the
  plan confirms versions.
- The existing logging library is kept (no switch); 026's reference, redaction, access line and error tracking are extended,
  not replaced.
- For the pilot, the log stack may run on the same host as the application but in separate containers; the application has
  no write or delete access to the store (it only writes to its own output), so a compromised application cannot erase logs.
  A separate host is recommended later and documented.
- Operator-facing tooling text (alert messages, dashboard titles, runbook) is English only; the bilingual rule applies to the
  clinic app and operator console, which this feature does not change.
- Warm and cold log tiers, tracing, a security information and event management system, and log-based billing or analytics
  are out of scope; a trace id field is reserved in the schema for a later increment.
- Error tracking (026) stays optional and unchanged except that it receives the same release version and reference.
- The notification channel (e-mail address, or a chat webhook later) is configured by the owner at deployment; the feature
  ships with e-mail support and documents others.
- Daily volume budget defaults are set in the plan from measured pilot traffic and are configurable.
