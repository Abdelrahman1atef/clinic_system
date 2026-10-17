# Feature Specification: Platform Commerce and Growth

**Feature Branch**: `028-platform-commerce-growth`

**Created**: 2026-10-14

**Status**: Draft

**Input**: User description: "Platform commerce and growth controls — implements MVP Spec §25 Platform (SaaS) Administration part 2 (amendment v1.23: plans, limits, module registry and entitlements, requireFeature, feature flags, trials, support sessions, announcements, MFA for clinic staff, passkeys for operators, PostgreSQL row-level security) and §26 Specialty registry and growth part 1 (body regions, specialties and sub-specialties with lifecycle statuses, organisation specialties, leads, specialty and demo requests, dedup, merge, erasure, specialty demand with the PRODUCT_VISION §7.3 score, funnel), and amends §5, §6, §17, §19, §20; covers phases.md Phase 8 [...]. Builds on 027. Pricing values are placeholders until decision D4. Every platform route behind the platform matrix and recorded in the platform audit log; two-tenant isolation tests for every tenant route touched; entitlement hiding tested in the clinic app; every string in English and Arabic." (Full prompt in `specs/README.md` § 028.)

**Source**: `docs/saas-docs/` (owner's SaaS roadmap, 2026-10-08), milestone **M3 Commercial controls and growth**: "plans,
limits, entitlements and lifecycle enforced; demand capture ready for the public site". After 027 the platform can host
several clinics, see them and suspend them, but it cannot sell anything:

- every clinic gets every module and has no limit on users, branches, messages or storage; the plan is a free label;
- there is no trial, so a clinic created for a prospect is either fully live or not at all;
- the operator cannot look inside a clinic to help with a problem without asking for the Owner's password;
- clinic Owners and Admins, who can see and export every patient, sign in with a password only;
- clinic isolation rests on application code alone — one forgotten filter is a leak (027 decision P1 brought database
  row-level security forward to this feature, "before a second paying clinic");
- the operator has nowhere to record prospects, demo requests or which specialties the market asks for, so the public
  site (029) has nothing to send its requests to and the next specialty (033) cannot be chosen from evidence.

**Spec sections implemented** (MVP spec amendment **v1.23**, written after clarify and before planning — constitution I):
- **§25 Platform (SaaS) Administration, part 2**: plans, limits and per-clinic limit overrides; the module registry and
  entitlement resolution; feature switches (global and per clinic); trials; support sessions; announcements; passkeys
  for operators; row-level security and its audited bypass; additions to the platform permission matrix and API.
- **§26 Public Site, Specialty Registry & Growth, part 1**: body regions, specialties and sub-specialties with their
  lifecycle, organisation specialties, leads with consent and attribution, lead events, specialty and demo requests,
  de-duplication, merge, erasure, the specialty demand view and its score, the funnel view. Part 2 (public endpoints,
  the public site, sign-up, onboarding, invitations) is feature 029.
- **§5 Organization**: the plan becomes a reference to a plan record (replacing the free `subscription_plan` label);
  trial end date; organisation specialties.
- **§6 Users, Roles, Permissions, Auth**: optional two-step sign-in for clinic staff, required for Owners and Admins on
  paid plans; effective permissions intersected with entitlements; support sessions as a third kind of clinic session.
- **§17 Audit**: `audit_logs.impersonator_id` filled during support sessions; bypass use recorded.
- **§19 Database**: new tables and indexes, row-level rules on clinical and personal tables. **§20 Permission matrix**:
  entitlement column per resource; new tenant permissions (support access, plan and usage); platform matrix additions.

**phases.md items covered** (Phase 8 — Commercial controls and growth): Plans, limits and entitlements · Module
registry · Feature flags · Trials · Specialty registry · Leads and specialty demand · Support sessions (impersonation) ·
Announcements · MFA for clinic Owners and Admins · Passkeys for operators · Database row-level security. (Public API and
public site are 029-A.)

**Builds on**: 003 RBAC (`effectivePermissions` resolved per request, matrix replay tests, client `usePermissions` and
navigation hiding); 004 / 027 audit logs (immutable, `impersonator_id` column added empty by 027); 005 / 026 sessions
(cookie transport, revocation, lockout); 014 alerts seam (`registerAlertSource`, the bell); 013 phone canonicalisation;
023 notifications and messaging limits; 024 consent model and CSV formula guard; 026 per-address limits, performance
budgets and support contacts; 027 platform realm (roles, step-up, allowed addresses, TOTP, recovery codes), console
(`admin/`), platform audit, provisioning routine, tenant lifecycle enforcement and status cache, usage metering
(`tenant_usage_daily`), envelope encryption, and data access shaped for one clinic-scoped transaction per request
(027 FR-044).

**Out of scope**:
- **Feature 029**: the public site and public endpoints (`/api/public/*`), CAPTCHA, self-service sign-up and
  verification, onboarding checklist, staff invitations, visitor-level funnel events. This feature provides the lead,
  request and registry services those endpoints will call, and reserves the visitor steps of the funnel.
- **Feature 030**: subscriptions, payment gateway, platform invoices, proration, dunning, automatic trial conversion by
  card, revenue metrics. In 028 a clinic moves from trial to active by an operator action (sales-led).
- **Feature 031 / 032**: tenant export and deletion, domains, identity memberships.
- Custom platform roles; custom plan logic per clinic beyond limit and feature overrides; an external CRM integration.
- Passwordless sign-in for clinic staff; passkeys for clinic staff (later).
- Any change to clinical, billing, messaging content or reporting behaviour beyond hiding what is not entitled, enforcing
  limits, and support-session restrictions.

## Clarifications

Per the owner's standing instruction (027 clarify, 2026-10-12), each open decision was answered with the recommended
option **after** checking it online against current best practice and its edge cases; where research showed a gap the
recommendation was adjusted. Sources are listed under each decision in "Decisions" below.

### Session 2026-10-14

- Q: Who decides whether platform support may look inside a clinic, and how is it controlled? → A: Read-only sessions
  are allowed with notice by default, full sessions only with an Owner's approval (auto-selected after research);
  adjusted — the clinic Owner chooses the policy (*allowed with notice* default / *approval required for every session*
  / *off*), a ticket reference is required with the reason, full sessions never act as an Owner, the Owners are also
  e-mailed, an approval starts one session only. (C1)
- Q: What happens when a trial ends and nobody activated the clinic? → A: Past due for a 7-day grace, then suspended
  (read-only and export) — auto-selected after research; adjusted — never cancelled or deleted automatically, the
  suspension records that it came from the trial so extending or activating lifts it (an operator's suspension is never
  lifted that way), Owner notices say when patient reminders stop. (C2)
- Q: What happens to patient reminders when a clinic reaches its monthly message limit? → A: Hard caps with an upgrade
  hint (auto-selected after research); adjusted — appointment confirmations and reminders through the clinic's own
  connected channel are counted but never blocked; the 10 % buffer then stop applies only to sends through the
  platform's default identity; refusals answer 403 `errors.plan_limit_reached` with limit, allowed, used and hint. (C3)
- Q: When a module is turned off, can the clinic still see the records it created with it? → A: Adjusted after research
  — yes, read-only: record-holding modules stay viewable, printable and exportable while creating and editing are
  refused; tools without records of their own are hidden; the single-patient export works under every plan. (C4)
- Q: Which clinic staff must use a second factor? → A: Adjusted after research — Owners and Admins on **every** plan,
  trials included (not only paid plans), optional for other staff, and an Owner can require it for everyone. (C5)

## Decisions (verified 2026-10-14)

- **C1 (D8) — Support sessions.** Clinic setting *Support access* (Owner): *allowed with notice* (default, written into
  the data-processing agreement) — read-only sessions start after the operator's reason, Owners are notified in the
  bell and by e-mail and can end them; *approval required* — every session, read-only too, waits for an Owner's
  approval; *off* — no session can start and active ones end at once. Full sessions always need an Owner's approval,
  never act as an Owner (the console suggests the least-privileged staff member able to reproduce the problem), and an
  approval starts exactly one session. A session has no refresh: it ends at its hard expiry (≤ 60 minutes); a new
  session needs a new reason. The reason is a ticket reference plus text (one documented request per session — the
  "minimum necessary" idea). Every change of the setting is recorded in both audit logs. Sources: WorkOS "Support
  impersonation & delegated sessions"; Microsoft Purview Customer Lockbox; Frontegg user impersonation; RFC 8693 (actor
  claim); KSA PDPL implementing regulations (processor acts on the controller's documented instructions).
- **C2 (D5) — Trial end.** *trialing* → (end, not activated) *past_due* for a 7-day grace (configurable; everything
  works, Owner banner) → *suspended* with cause *trial ended* (read-only and export, nothing deleted). Nothing in this
  feature cancels or deletes a clinic automatically — cutting a provider off its own medical records is treated as
  impermissible by health regulators even in a fee dispute. Extending or activating lifts a *trial ended* suspension;
  an operator suspension is lifted only by *reactivate*. Owner notices (3 days before, last day, grace end) state that
  patient reminders stop on the suspension date; links in reminders already sent keep working. Sources: Stripe trial
  end behaviour (pause / cancel); Condens and Pipedrive trial-expiry policies; HHS/ONC information-blocking guidance on
  EHR "kill switches" (Frier Levitt; HIPAA Journal).
- **C3 (D4) — Limits.** Hard caps with an upgrade hint. Thresholds: one notice to Owners at 80 % and one at 100 % per
  month (reset by an upgrade). Appointment confirmations and reminders through the clinic's own connected channel are
  counted but never blocked (the clinic pays its own provider; stopping reminders removes the patient's easy way to
  cancel). Through the platform's default identity they continue to 110 %, then stop with the reason. Manual messages,
  campaigns and other automations (invoice issued, overdue, follow-up) are hard-capped; a running campaign pauses.
  Counters reset at the start of the month in the organisation's time zone; support-session and platform actions never
  count. Refusal: 403 `errors.plan_limit_reached` with `limit`, `allowed`, `used`, `upgrade_hint` (402 is still
  reserved in RFC 9110; RFC 9457's own "out of credit" example uses 403). Sources: RFC 9110; RFC 9457; Knock usage
  threshold alerts; NHS NE London ICB SMS reminders notice.
- **C4 — Records of a module that is off.** Record-holding modules (dental chart, perio, intake, insurance coverage and
  insurer receivables, invoices and credit notes, documents) become read-only: view, print and include in the patient's
  export; create and edit refused with "not included in your plan". Tools without records of their own (segment
  builder and campaigns, automations, perio research analytics, 3-D view, cohort export, clinical import) are hidden.
  The single-patient export used for access requests works under every plan. Re-enabling restores editing; nothing is
  migrated. Sources: ONC information-blocking FAQ (contract terms restricting record access); California Healthline on
  ONC; SaaS downgrade practice (ClickUp).
- **C5 — Clinic second factor.** Required for Owners and Admins on every plan and trial (OWASP: require MFA for
  privileged users; HIPAA Security Rule NPRM 2025: MFA for systems with health data; NCA ECC-2:2024 privileged access);
  optional for other staff; an Owner can require it for everyone. No "remember this device" (NIST SP 800-63B-4).
  A password reset never bypasses it. Every factor change and every failed second step notifies the user; recovery
  codes carry at least 64 bits of entropy; generating a new secret does not reset the failed-attempt counter; resetting
  an Owner's factor from the console follows a documented identity check. The clinic refresh lifetime (7 days, 026) is
  longer than NIST's AAL2 re-authentication guidance and is recorded as accepted drift, unchanged here. Sources: NIST SP
  800-63B-4; OWASP Multifactor Authentication Cheat Sheet; HHS HIPAA Security Rule NPRM summary (Hunton); NCA ECC
  overview (LoginTC).
- **C6 (027 P1) — Row-level security.** Every table that carries clinic data is covered (clinical and personal tables
  first, then the rest, all within this feature); global tables (permissions, plans, registry, leads, platform tables)
  are on an explicit exempt list that an automated check keeps complete — a new clinic table without a rule fails the
  build. Child tables that reach their clinic only through a branch or a parent row receive their own organisation
  column (filled by the migration, indexed). Rules allow and check rows only when they match the transaction's
  organisation, treating an empty setting as no organisation (an empty value left by an earlier transaction on a pooled
  connection must give no rows, not an error); rules apply to the tables' owner too; the application's database user
  cannot bypass them and owns no table; migrations and the audited bypass use separate database users. Contract tests
  connect as the application user. Sources: AWS prescriptive guidance — RLS recommendations and the pool model; Prisma
  client-extensions RLS example; Supabase RLS performance guidance; Bytebase "Postgres RLS footguns".
- **C7 (027 P5) — Operator passkeys.** Passkeys with user verification, bound to the console's exact address, no
  attestation required. The authenticator app stays mandatory at enrolment as the set-up and recovery factor. Once an
  operator has two passkeys, a platform owner can switch the realm to *passkey required*: the authenticator code is then
  accepted only as recovery (e-mail, platform audit entry, prompt to register a new passkey). Any authenticator-code
  sign-in by an operator who has passkeys is logged as a possible downgrade. Synced passkeys report a zero counter: the
  counter check is skipped when both values are zero and only flagged, never refused. Sources: NIST SP 800-63B-4 and
  SP 800-63Bsup1 (syncable authenticators, AAL2); OWASP MFA Cheat Sheet (no fallback to lower assurance); FIDO Alliance
  "Passkeys: the journey to prevent phishing".
- **C8 — Leads and PDPL.** Contact consent and marketing consent stay separate, each with time and text version;
  *notify me of progress* is a third, separate consent; each e-mail says how to stop (one-click link with 029's public
  endpoints). A manually entered lead
  records its lawful basis (*consent*, *own request*, *legitimate interest*), where the contact came from and who
  entered it. Leads that never became a clinic are anonymised automatically after 24 months without activity (the
  erasure path, counts kept); those due within 30 days are listed for the operator. Sources: Clyde & Co on the KSA PDPL
  implementing regulations (2023) and the 2025 consultation; PDPL Article 18 (destruction when the purpose ends); CNIL
  prospect-data retention (3 years ceiling).

## User Scenarios & Testing *(mandatory)*

Fourteen small stories, in build order. Each one works and can be tested on its own.

### User Story 1 - The database itself keeps clinics apart (Priority: P1)

Even if a piece of code forgets to filter by clinic, the database only returns and accepts the signed-in clinic's
patient and clinical records.

**Why this priority**: a second paying clinic must not depend on every query being perfect (027 decision P1).

**Independent Test**: in clinic B's request, run a patient query with no clinic filter. Only clinic B's patients come
back. Try to save a record carrying clinic A's id. The database refuses.

**Acceptance Scenarios**:

1. **Given** a clinic request, **When** a query on a protected table has no clinic filter, **Then** only that clinic's
   rows are returned.
2. **Given** no clinic set, **When** a protected table is read, **Then** nothing is returned.
3. **Given** a clinic request, **When** it writes a row of another clinic, **Then** the database refuses.
4. **Given** a cross-clinic job or console read, **When** it runs, **Then** it uses the separate bypass path and the
   use is recorded.
5. **Given** the 026 performance check, **When** it runs with the rules on, **Then** every budget still holds.

---

### User Story 2 - A clinic sees only the modules it is entitled to (Priority: P1)

Every capability has a module key. A clinic's menus, tabs, pages and actions follow its entitlements and its staff's
roles together. Nothing a clinic is not entitled to is reachable, even by typing the address.

**Why this priority**: plans, trials and specialties all depend on it.

**Independent Test**: turn off periodontal charting for clinic A. Its doctor no longer sees the perio tab, page or
menu entry; the API refuses perio routes. Clinic B is unchanged.

**Acceptance Scenarios**:

1. **Given** a module not entitled, **When** a staff member signs in, **Then** its menus, tabs and buttons are hidden.
2. **Given** a module not entitled, **When** its route is called directly, **Then** it is refused.
3. **Given** a module entitled but not in the user's role, **When** they sign in, **Then** it stays hidden (role grants
   still apply).
4. **Given** an entitlement change, **When** one minute passes, **Then** every open session follows it.
5. **Given** a module that holds records is turned off, **When** a user opens a patient, **Then** those records can be
   read and printed but not created or edited.
6. **Given** a module turned off, **When** it is turned on again, **Then** editing works again on every earlier record.
7. **Given** a clinic page in the console, **When** the operator opens *Features*, **Then** each module shows on/off and
   why (plan, override, specialty, global switch).

---

### User Story 3 - The operator manages plans (Priority: P1)

The operator defines plans: bilingual names, monthly and yearly prices in SAR, limits and included modules. A plan in
use is never deleted, only retired.

**Why this priority**: a clinic's entitlements and limits come from its plan.

**Independent Test**: create a plan "Clinic" with 10 users and perio included. Assign it to clinic A with a reason.
Clinic A's limits and modules follow it.

**Acceptance Scenarios**:

1. **Given** the plans screen, **When** a platform owner creates or edits a plan, **Then** it is saved with its
   history.
2. **Given** a plan in use, **When** someone tries to delete it, **Then** it is refused; it can be retired.
3. **Given** a retired plan, **When** the operator assigns plans, **Then** it is not offered; clinics on it keep it.
4. **Given** a clinic page, **When** the operator changes its plan with a reason, **Then** the change and the reason
   appear in the history.
5. **Given** existing clinics, **When** this feature is installed, **Then** each keeps every module it uses today.

---

### User Story 4 - Limits are enforced with an upgrade hint (Priority: P1)

A clinic cannot add more users, providers, branches, monthly messages or storage than its plan allows. The refusal says
what the limit is and how to upgrade. The operator can raise a limit for one clinic with a reason and an end date.

**Why this priority**: limits are what the price buys.

**Independent Test**: on a 3-user plan with 3 users, add a fourth. It is refused with the limit and the upgrade hint.
Raise the limit to 4 until next month. The fourth user saves.

**Acceptance Scenarios**:

1. **Given** a clinic at a limit, **When** it creates one more, **Then** it is refused with the limit and an upgrade
   hint.
2. **Given** a clinic over a limit after a downgrade, **When** nothing new is created, **Then** nothing is deleted or
   deactivated.
3. **Given** a limit override with a reason and an end date, **When** it is active, **Then** the new value applies.
4. **Given** an override past its end date, **When** the clinic creates something, **Then** the plan's limit applies
   again.
5. **Given** a clinic's Owner, **When** they open *Plan and usage*, **Then** they see the plan, each limit and the usage.
6. **Given** the monthly message limit, **When** usage reaches 80 % and 100 %, **Then** the Owner is notified.
7. **Given** a clinic at its message limit with its own WhatsApp, **When** tomorrow's reminders run, **Then** they are
   still sent (counted, never blocked).

---

### User Story 5 - The operator switches features on or off (Priority: P2)

A feature switch can be set for everyone or for one clinic, with a reason and an end date. It is used to roll a feature
out gradually or to stop it quickly.

**Why this priority**: safe roll-outs and emergency stops without a deployment.

**Independent Test**: switch the 3-D perio view off for everyone. It disappears in every clinic. Switch it on for
clinic A until Friday. Only clinic A sees it.

**Acceptance Scenarios**:

1. **Given** a global switch, **When** a platform owner turns it off, **Then** the feature disappears in every clinic.
2. **Given** a per-clinic switch, **When** it is set with a reason and an end date, **Then** only that clinic follows
   it, until the end date.
3. **Given** a switch scheduled to start later, **When** its start time comes, **Then** it takes effect without anyone
   acting.
4. **Given** a sub-feature without its own permission (e.g. automations), **When** it is switched off, **Then** its
   route is refused and its screen hidden.

---

### User Story 6 - A clinic can start on a trial (Priority: P2)

The operator creates a clinic as a trial (14 days by default) or extends a trial with a reason. When a trial ends, the
Owner is told and the clinic follows the trial-end rules until the operator activates it.

**Why this priority**: prospects need to try before they buy; until 030 the operator converts them by hand.

**Independent Test**: create a trial clinic. Its Owner sees "Trial — 14 days left". Extend by 7 days. Activate it on a
plan. The banner disappears.

**Acceptance Scenarios**:

1. **Given** the create-clinic form, **When** the operator chooses *Trial*, **Then** the clinic starts trialing with an
   end date.
2. **Given** a trial clinic, **When** its Owner signs in, **Then** a banner shows the days left.
3. **Given** a trial, **When** the operator extends it with a reason, **Then** the end date moves and the history shows
   it.
4. **Given** a trial ending in 3 days, **When** the daily run passes, **Then** the Owner is notified.
5. **Given** a trial that has ended, **When** no one activated it, **Then** the clinic follows the trial-end rules.
6. **Given** a trial or past-due clinic, **When** the operator activates it on a plan, **Then** it becomes active.

---

### User Story 7 - Clinic Owners and Admins use a second factor (Priority: P1)

Any staff member can turn on two-step sign-in with an authenticator app. Owners and Admins must, on every plan.

**Why this priority**: Owners and Admins can read and export every patient; a stolen password must not be enough.

**Independent Test**: clinic A's Owner signs in and must set up the authenticator before continuing. Next sign-in asks
for a code.

**Acceptance Scenarios**:

1. **Given** any staff member, **When** they turn on two-step sign-in, **Then** they scan a code, confirm it and get
   recovery codes.
2. **Given** an Owner or Admin without a factor, **When** they sign in, **Then** they must set one up first.
3. **Given** a factor set up, **When** the user signs in, **Then** a code is asked after the password.
4. **Given** a lost factor, **When** another Owner or Admin resets it, **Then** the user sets it up again at next
   sign-in.
5. **Given** an Owner who lost their factor and has no other Owner, **When** support resets it from the console with a
   reason, **Then** it is reset and both logs record it.

---

### User Story 8 - Support looks inside a clinic, read-only (Priority: P2)

To answer a question, support opens the clinic app as a chosen staff member, read-only, for up to 60 minutes, with a
reason. The clinic sees a banner and the Owner can see and end the session.

**Why this priority**: today the only way to see a clinic's problem is to ask for a password.

**Independent Test**: support starts a 30-minute read-only session as clinic A's receptionist. The clinic app opens in a
new tab with a banner. Saving is refused. Clinic A's Owner sees the session and ends it. The tab stops working.

**Acceptance Scenarios**:

1. **Given** a clinic page, **When** support starts a session with a staff member, a reason and a duration up to 60
   minutes, **Then** the clinic app opens in a new tab with a banner and the end time.
2. **Given** a read-only session, **When** support tries to save anything, **Then** it is refused.
3. **Given** a session, **When** it ends, expires or the Owner ends it, **Then** the next request is refused.
4. **Given** a session, **When** support opens pages, **Then** each request is in the clinic log with the operator and
   in the platform log.
5. **Given** a session starting, **When** it starts, **Then** the clinic's Owners get a notification and an e-mail.
6. **Given** the Owner set *Support access* to *approval required* or *off*, **When** support starts a session,
   **Then** it waits for approval or is refused.

---

### User Story 9 - Full support access only with the Owner's approval (Priority: P2)

For a fix that needs changes, a platform owner asks for full access. The clinic's Owner approves it in the app. Even
then, passwords, roles, second factors and exports stay out of reach.

**Why this priority**: changes inside a clinic's records need the clinic's consent (decision D8).

**Independent Test**: request full access to clinic A. Its Owner approves it. Support edits an appointment. Changing a
role is refused. The appointment's log entry names the operator.

**Acceptance Scenarios**:

1. **Given** a full-access request, **When** the Owner has not approved it, **Then** no session starts.
2. **Given** the Owner's approval, **When** support uses the session, **Then** changes are allowed and recorded with the
   operator.
3. **Given** a full session, **When** it tries to change passwords, users, roles, second factors or export, **Then** it
   is refused.
4. **Given** a request nobody answers in 30 minutes, **When** the time passes, **Then** it expires.
5. **Given** the Owner, **When** they decline, **Then** support is told and nothing starts.

---

### User Story 10 - Operators can sign in with a passkey (Priority: P2)

An operator can add a passkey (phone, laptop or security key) and use it instead of the authenticator code. It cannot
be phished.

**Why this priority**: the operator realm has power over every clinic; NIST SP 800-63B-4 asks for a phishing-resistant
option.

**Independent Test**: add a passkey in *My account*. Sign out. Sign in with password and passkey. Confirm a risky action
with the passkey.

**Acceptance Scenarios**:

1. **Given** *My account*, **When** the operator adds a named passkey, **Then** it is listed.
2. **Given** a passkey, **When** the operator signs in, **Then** the passkey replaces the code.
3. **Given** a risky action, **When** the operator confirms with a passkey, **Then** it counts as a fresh confirmation.
4. **Given** a passkey, **When** the operator removes it, **Then** it no longer works and they get an e-mail.
5. **Given** the realm switched to *passkey required*, **When** an operator with two passkeys signs in with a code,
   **Then** it counts as recovery: they are e-mailed and asked to add a passkey.

---

### User Story 11 - The operator curates the specialty registry (Priority: P2)

Body regions, specialties and sub-specialties, each with a status (requested → planned → in development → beta →
available, partial, declined), a bilingual summary and what is or is not included. Each clinic has its specialties.

**Why this priority**: the public site (029) and entitlements read it; demand is counted against it.

**Independent Test**: add "Dermatology" under "Skin" as planned. Try to make it available: refused (no module). Set
clinic A's specialties to Dentistry (primary).

**Acceptance Scenarios**:

1. **Given** the registry, **When** a platform owner adds a body region or specialty, **Then** it is saved in both
   languages.
2. **Given** a specialty without existing module keys, **When** it is set to available or partial, **Then** it is
   refused.
3. **Given** a status change, **When** it is saved with a note, **Then** the history shows it.
4. **Given** a clinic page, **When** the operator sets its specialties, **Then** its entitlements follow within a
   minute.
5. **Given** existing dental clinics, **When** this feature is installed, **Then** each has Dentistry as primary.

---

### User Story 12 - The operator records leads and requests (Priority: P2)

Every prospect is a lead: contact, interest, consent, source and status from *new* to *won*, *lost* or *nurture*.
Specialty requests and demo requests attach to a lead. Duplicates are caught by e-mail and phone. A lead can be merged
or erased on request.

**Why this priority**: the public site's forms (029) need somewhere to land; sales needs one list.

**Independent Test**: add a lead with a phone. Add another with the same phone in a different format: the first one is
offered. Schedule a demo. Erase the lead: its contact details are gone, its counts remain.

**Acceptance Scenarios**:

1. **Given** the leads screen, **When** support adds a lead with its lawful basis and source, **Then** it is listed as
   *new*.
2. **Given** a new lead whose e-mail or phone matches one, **When** it is saved, **Then** it joins the existing lead.
3. **Given** a lead, **When** support changes its status, assigns it or adds a note, **Then** the timeline shows it.
4. **Given** a lead, **When** a specialty or demo request is added, **Then** it appears on the lead and in demand.
5. **Given** two leads, **When** they are merged, **Then** one lead keeps all requests and events.
6. **Given** an erasure request, **When** a platform owner erases a lead, **Then** contact details are removed and
   counts stay.
7. **Given** a lead, **When** it is converted, **Then** the create-clinic form opens pre-filled and the lead links to
   the clinic.
8. **Given** an unconverted lead without activity for 24 months, **When** the daily run passes, **Then** it is
   anonymised like an erasure.

---

### User Story 13 - The operator sees specialty demand and the funnel (Priority: P3)

A demand table ranks specialties by requests, qualified leads, design-partner offers and a score. A funnel shows how
leads move from new to won and where most drop.

**Why this priority**: it decides the next specialty (033) from evidence.

**Independent Test**: create leads for two specialties. The demand table counts them and ranks them by score. The
funnel highlights the step with the biggest drop.

**Acceptance Scenarios**:

1. **Given** the demand view, **When** it opens, **Then** each specialty shows requests (30 days / all), qualified,
   design partners, countries, trend and score.
2. **Given** a specialty row, **When** it is opened, **Then** its leads are listed.
3. **Given** requests with free text only, **When** the operator maps one to a specialty, **Then** it counts there.
4. **Given** the funnel, **When** filters are set, **Then** counts, conversion rates and the biggest drop update.

---

### User Story 14 - The operator posts announcements to clinics (Priority: P3)

A bilingual announcement for all clinics, some plans, some specialties or chosen clinics, for a time window, appears in
the clinic bell. Critical ones also show as a banner.

**Why this priority**: maintenance windows and new features need a channel to clinics.

**Independent Test**: post a maintenance notice to all clinics for tomorrow. It appears in every bell tomorrow, in
each user's language, and disappears after.

**Acceptance Scenarios**:

1. **Given** the announcements screen, **When** support posts one with an audience and window, **Then** matching
   clinics see it in the bell during the window.
2. **Given** a dismissible announcement, **When** a user dismisses it, **Then** it no longer shows for that user.
3. **Given** a critical announcement, **When** it is active, **Then** a banner shows until the window ends.
4. **Given** a clinic outside the audience, **When** its users open the bell, **Then** it is not there.

---

### Edge Cases

- **Row-level rules**: a request that touches no protected table works as before; a job that forgets to set the clinic
  sees nothing and writes nothing (fails closed) instead of reading everything; a long-running job processes clinics one
  at a time, each in its own scope; the clinic set for one request never leaks into the next request on the same pooled
  connection.
- A table reaches its clinic only through a branch (e.g. via the branch of an appointment): it is still protected —
  the clinic is carried on the row itself or resolved by the rule.
- The platform console reads clinic metadata (counts, staff metadata, usage): it uses the audited bypass, never a clinic
  scope, and still never returns patient data (027 rule P19).
- **Entitlements**: a module is turned off while a user has its page open — the next action is refused with a
  bilingual "not included in your plan" message and the menu entry disappears within a minute.
- A module is turned off: existing records it created stay in the database untouched, readable and printable (C4);
  patient-level clinical history keeps listing them; a patient's own export includes them even when the exchange module
  is off.
- A pooled database connection that just served clinic A serves an unscoped query: it returns no rows (an empty
  setting means no clinic), never an error and never clinic A's rows.
- Core modules (patients, scheduling, visits, users and roles, audit, settings) cannot be turned off by a plan, an
  override or a switch; trying is refused.
- A clinic has a specialty whose modules are not in its plan: the modules stay off (entitlement needs both).
- A per-clinic switch turns on a module of a specialty the clinic does not have: it stays off; the *Features* tab
  explains why.
- **Plans**: two operators edit the same plan at once — the second save is refused as stale and shows the newer
  version.
- A plan's price changes: the change is recorded; it has no billing effect until 030 (prices are display data until
  then and are placeholders until decision D4).
- A plan is retired while clinics use it: they keep it until moved; it cannot be assigned anew.
- **Limits**: two staff create the last allowed user at the same moment — exactly one succeeds.
- Reactivating a deactivated user, restoring a branch or re-flagging a user as provider counts as a creation for the
  limit.
- A clinic on a lower plan has more users than allowed (downgrade): nothing is deactivated; only new additions are
  refused until under the limit.
- The monthly message limit is reached (C3): manual messages, campaigns and the other automations are refused (a
  running campaign pauses with the reason); appointment confirmations and reminders through the clinic's own channel
  keep going (counted); through the platform's default identity they continue to 110 % and are then recorded as not
  sent with the reason; Owners are notified once at 80 %, once at 100 % and when reminders stop.
- The clinic upgrades mid-month after reminders stopped: they resume at once; the 80 % / 100 % notices are re-armed.
- The month changes: counters restart at midnight of the first day in the organisation's time zone.
- Actions taken during a support session or by the platform never count towards a limit.
- An upload would pass the storage limit: refused before the file is stored, with the limit and the upgrade hint.
- An override ends while usage is above the plan's limit: nothing is removed; new creations are refused.
- **Trials**: a trial ends on a weekend or holiday — the same rules apply; the Owner was told 3 days before and on the
  last day.
- A trial is extended after it already ended (clinic past due, or suspended with cause *trial ended*): it returns to
  trialing with the new end date.
- A trial clinic is suspended by the operator: suspension wins; extending does not lift it.
- Reminders stop when a trial-ended clinic is suspended: confirm / cancel links in reminders already sent keep working.
- Nothing in this feature moves a clinic to *cancelled* or deletes it automatically.
- **Clinic second factor**: on release, Owners and Admins already signed in keep their session; the factor is required
  at their next sign-in. A user promoted to Admin is asked at their next sign-in.
- Generating a new factor secret does not reset the failed-attempt counter; every failed second step and every factor
  change notifies the user.
- A staff member types the same code twice within its 30 seconds — the second is refused.
- Code and recovery-code failures count towards the same lock-out as wrong passwords (§6 rule 8).
- A password reset link does not bypass the second factor: after setting a new password, a user with a factor is asked
  for a code before a session opens.
- The only Owner loses their phone and recovery codes: support resets the factor after an out-of-band identity check
  (documented in the support runbook), with a reason, a fresh operator confirmation, both logs, and an e-mail to the
  Owner.
- The 026 one-click development sign-in skips the second factor only in development builds.
- **Support sessions**: the chosen staff member is deactivated during the session — the session ends.
- The Owner switches *Support access* to *off* during a session — active sessions end at once.
- The approving Owner is deactivated before the session starts — the approval is void.
- The operator's role changes or the operator is deactivated during a session — the session ends.
- A clinic has no active Owner — full sessions (and every session under *approval required*) cannot start.
- The operator closes the tab — the session still ends only at its expiry or when ended; a new session needs a new
  reason.
- The clinic is suspended during a session — the session continues read-only (suspension already forbids changes).
- Two operators start sessions in the same clinic — both are allowed, each with its own banner and log entries.
- An operator's console session ends (sign-out, idle) — their support sessions end too.
- The hand-off link that opens the clinic app is used twice, after 60 seconds, or from an address outside the platform's
  allowed list — it is refused.
- A full-access session tries to send a campaign — refused like exports (bulk messaging is out of reach); individual
  patient messages are allowed.
- The Owner approves a full-access request after it expired — the approval is refused; support must ask again.
- **Passkeys**: an operator loses their only passkey — the authenticator code and recovery codes still work (the
  authenticator stays mandatory as the recovery factor); under *passkey required* that sign-in is recorded as recovery.
- A synced passkey reports a zero signature counter — accepted; a counter that goes backwards on a device-bound passkey
  is flagged for review, not refused.
- A passkey created for another address (a phishing site) cannot be used on the console — the browser and the server
  both refuse.
- **Registry**: a specialty with sub-specialties is declined — its sub-specialties keep their own statuses.
- A specialty's module key is removed from the code later — the start-up check flags it and the console shows the
  specialty as inconsistent; nothing published changes automatically.
- A specialty assigned to clinics is moved back to planned or declined — the clinics keep it; it cannot be assigned anew.
- **Leads**: a request arrives with an e-mail matching one lead and a phone matching another — it joins the e-mail
  match and the console flags the pair for review.
- An erased lead's contact sends a new request — it creates a new lead (erased data is not kept to match against).
- Phone numbers in different formats (`0501234567`, `+966 50 123 4567`) — both match after canonicalisation (013).
- A lead CSV export contains names starting with `=`, `+`, `-` or `@` — neutralised (024 rule).
- A lead withdraws marketing consent or progress notices (by reply or request) — the withdrawal time is recorded; nothing
  more of that kind is sent to them; contact consent is unaffected.
- A lead converted to a clinic is not auto-anonymised; it follows the clinic's account rules.
- **Demand**: a specialty has no rating for fit, market or risk — the score counts those factors as zero and says "not
  rated".
- **Announcements**: an announcement's window has already ended when it is saved — refused. A clinic joins the
  audience (changes plan) during the window — it sees the announcement from then on.
- An announcement targeted at Owners and Admins is not shown to other roles.

## Requirements *(mandatory)*

### Functional Requirements

**Database row-level security (US1)**

- **FR-001**: Every table that carries clinic data MUST be protected by database row-level rules so that a database
  session sees and writes only rows of the organisation set for the current transaction (C6) — clinical and personal
  tables first, then the rest, all in this feature. Global tables MUST be on an explicit exempt list; an automated check
  MUST fail when a table carries clinic data and has neither rules nor an exemption. Tables that reach their clinic only
  through a branch or a parent row MUST carry their own organisation column, filled by the migration and indexed.
- **FR-002**: The organisation MUST be set for each transaction from the authenticated request (or, in a job, from the
  organisation being processed) and MUST NOT outlive that transaction on a pooled connection.
- **FR-003**: With no organisation set — including an empty setting left by an earlier transaction on the same pooled
  connection — protected tables MUST return no rows without an error and MUST refuse writes (fail closed).
- **FR-004**: The application MUST connect as a database role that cannot bypass the rules and owns no table, and the
  rules MUST also apply to the tables' owner; migrations MUST run as a separate role; work that is inherently
  cross-organisation (console metadata reads, usage counting, webhook routing, provisioning, migrations, seeding,
  start-up provisioning) MUST use a separate bypass path, and each use MUST be recorded (platform audit log for the
  console; a run entry naming the job and the organisations touched for jobs).
- **FR-005**: The existing application-level organisation filters MUST stay (defence in depth); automated tests MUST
  prove an unfiltered query returns only the current organisation's rows and a cross-organisation write is refused.
- **FR-006**: The 026 performance budgets MUST still be met with the rules enabled.

**Module registry and entitlements (US2)**

- **FR-007**: A module registry MUST name every capability with a key (at least: `core.patients`, `core.scheduling`,
  `core.today`, `core.encounters`, `core.intake`, `core.followups`, `core.documents`, `core.plans`, `core.billing`,
  `core.billing.insurance`, `core.communication.manual`, `core.communication.automations.basic`,
  `core.communication.automations.all`, `core.segmentation`, `core.reports`, `dental.chart`, `dental.perio`,
  `dental.perio.research`, `clinical.exchange`, `org.multibranch`), with bilingual names, the permission resources it
  covers, the specialty it belongs to (or core) and whether it is essential (cannot be turned off).
- **FR-008**: A module MUST be entitled for an organisation only when: it is in the organisation's plan or turned on by a
  per-organisation switch, and not turned off by one; it is core or belongs to one of the organisation's specialties;
  and its global switch is on. Essential core modules MUST always be entitled.
- **FR-009**: An action MUST be allowed only when the user's role grants it **and** the resource's module is entitled;
  the sign-in payload MUST carry the result so the clinic app's menus, tabs, pages and buttons hide automatically, and
  the server MUST refuse a non-entitled route with a bilingual "not included in your plan" reason.
- **FR-010**: Sub-features without a permission pair (e.g. automations, 3-D perio view, voice dictation) MUST be guarded
  by a feature check on their routes and hidden in the app.
- **FR-011**: Entitlements MUST be cached per organisation for at most 60 seconds and cleared on any plan, switch,
  override or specialty change; every open session MUST follow within 60 seconds.
- **FR-012**: Turning a module off MUST NOT delete, change or archive any record (C4). Records of a record-holding
  module (dental chart, perio, intake, insurance coverage and insurer receivables, invoices and credit notes, documents)
  MUST stay readable and printable and included in the patient's export, with creating and editing refused ("not
  included in your plan"); tools without records of their own (segment builder and campaigns, automations, perio
  research analytics, 3-D view, cohort export, clinical import) MUST be hidden and refused. The single-patient export
  MUST work under every plan. Patient-level history (timeline) MUST keep listing these records; turning the module on
  again MUST restore editing.
- **FR-013**: The console's clinic page MUST show a *Features* tab listing every module with its state and its source
  (plan, per-clinic switch with reason and end date, specialty, global switch).

**Plans (US3)**

- **FR-014**: A plan MUST have a unique code, names in English and Arabic, monthly and yearly prices in SAR, limits
  (users, providers, branches, messages per month, storage — each a number or unlimited), included module keys
  (validated against the registry), a public flag, a sort order and a status (*active*, *retired*). Prices MUST be
  marked as placeholders until decision D4 is recorded.
- **FR-015**: Platform owners MUST be able to create, edit and retire plans; a plan ever assigned to an organisation
  MUST NOT be deleted; a retired plan MUST NOT be assignable but organisations on it keep it. Every plan change MUST be
  recorded with before and after values.
- **FR-016**: Every organisation MUST have a plan; the plan replaces the free `subscription_plan` label. Changing a
  clinic's plan MUST need a reason and a fresh operator confirmation and MUST be recorded in the clinic's history.
- **FR-017**: The migration MUST give every existing organisation a plan that includes every module it can use today
  and no lower limits than its current usage, so nothing disappears; placeholder plans (Starter, Clinic, Multi-branch,
  Enterprise) MUST be seeded, not public until D4.

**Limits (US4)**

- **FR-018**: Creation MUST be refused when it would exceed the organisation's effective limit for: active staff users,
  active providers, active branches, messages created for sending in the current calendar month (organisation time
  zone, all channels; messages skipped by the limit, support-session and platform actions excluded) and stored bytes
  (documents and photos). Reactivating, restoring or re-flagging counts as creation. The check and the
  creation MUST be atomic (concurrent creations never pass the limit).
- **FR-019**: A refusal MUST answer 403 `errors.plan_limit_reached` with a bilingual message and the limit, the
  allowed value, the current usage and an upgrade hint (the platform's support contacts; for non-Owners, "ask your
  clinic Owner").
- **FR-020**: Messages at the monthly limit (C3): manual messages, campaigns and automations other than appointment
  confirmations and reminders MUST be refused (a running campaign pauses with the reason and resumes when allowed);
  appointment confirmations and reminders through the organisation's own connected channel MUST be counted but never
  blocked; through the platform's default identity they MUST continue up to 110 % of the limit, then be recorded as not
  sent with the reason. Owners MUST be notified once at 80 %, once at 100 % (per month, re-armed by an upgrade) and when
  reminders stop. Counters MUST restart on the first day of the month in the organisation's time zone; actions in a
  support session or by the platform MUST NOT count.
- **FR-021**: A lower limit (downgrade, override end) MUST NOT deactivate or delete anything; only new creations are
  refused.
- **FR-022**: Platform owners and finance MUST be able to set a per-organisation limit override (new value or unlimited)
  with a required reason and end date; an ended override MUST stop applying automatically; overrides ending in the next
  14 days MUST be listed in the console.
- **FR-023**: Clinic Owners and Admins MUST see a *Plan and usage* page: plan name, included modules, each limit with
  current usage, active overrides with end dates, trial days left, and the upgrade hint.

**Feature switches (US5)**

- **FR-024**: A feature switch MUST have a key (a module key or a sub-feature key), bilingual description, a global
  default (on / off) and an optional scheduled start; platform owners MUST be able to change the global state and set
  per-organisation switches (on / off) with a required reason and end date.
- **FR-025**: Switches MUST take effect at their start time and stop at their end date without operator action; every
  change MUST be recorded in the platform audit log with before and after values.

**Trials (US6)**

- **FR-026**: The operator MUST be able to create an organisation as *trialing* with a plan (default: the Clinic
  placeholder) and an end date (default length 14 days, from configuration — decision D5); a trial needs no payment
  details.
- **FR-027**: Platform owners, support and finance MUST be able to extend a trial with a reason (a trial that already
  ended — *past_due*, or *suspended* with cause *trial ended* — returns to *trialing*); each extension MUST be recorded
  in the status history.
- **FR-028**: Owners of a trialing organisation MUST see a banner with the days left; a daily run MUST notify Owners 3
  days before, on the last day and at the end of the grace period, each notice stating the date patient reminders stop.
- **FR-029**: When a trial ends without activation, the organisation MUST become *past_due* (everything works, Owners see
  "your trial has ended — contact us"); after a grace period (default 7 days, from configuration) it MUST become
  *suspended* with cause *trial ended* (read-only and export, 027 rule P11). Each status change MUST record its cause
  (*operator, trial ended*); each automatic change MUST be recorded in the status history. Nothing MUST cancel or
  delete an organisation automatically.
- **FR-030**: Platform owners and finance MUST be able to activate a trialing, past-due or *trial ended* suspended
  organisation on a plan, with a reason, making it *active* (sales-led conversion until 030); an operator suspension
  MUST be lifted only by *reactivate* (027).

**Second factor for clinic staff (US7)**

- **FR-031**: Any clinic staff member MUST be able to turn on two-step sign-in with an authenticator app (same code
  rules as 027 rule P2: 30-second steps, ±1 step, each code accepted once), receiving ten single-use recovery codes
  (each at least 64 bits of entropy) shown once; the factor secret MUST be stored encrypted (027 envelope encryption)
  and recovery codes hashed. No "remember this device" option.
- **FR-032**: Owners and Admins MUST set up the factor before they can do anything else after sign-in, on every plan
  and during trials (C5); an Owner MUST be able to require it for every staff member of their organisation.
- **FR-033**: Code and recovery-code failures MUST count towards the account lock-out of §6 rule 8 and generating a new
  secret MUST NOT reset that counter; a password reset MUST NOT open a session for a user with a factor until a code is
  given.
- **FR-034**: Using a recovery code, regenerating them, turning the factor off, a factor reset and a failed second step
  MUST notify the user by e-mail; staff on whom the factor is required MUST NOT be able to turn it off.
- **FR-035**: An Owner or Admin (users write) MUST be able to reset another staff member's factor; platform owners and
  support MUST be able to reset a clinic user's factor from the console with a reason and a fresh confirmation, recorded
  in both audit logs, after the documented identity check of the support runbook.

**Support sessions (US8, US9)**

- **FR-036**: Platform owners and support MUST be able to start a *read-only* support session for an organisation as a
  chosen active staff member, with a required ticket reference and reason and a duration of at most 60 minutes, after a
  fresh confirmation. A session MUST have no refresh: it ends at its hard expiry; a new session needs a new reason.
- **FR-037**: A *full* support session MUST be requestable by platform owners only, MUST NOT act as an Owner (the
  console suggests the least-privileged staff member), and MUST start only after an active Owner of the organisation
  approves it in the clinic app; an approval MUST start exactly one session; an unanswered request MUST expire after 30
  minutes; the Owner MUST be able to decline it.
- **FR-037a**: Each organisation MUST have a *Support access* setting, changed only by an Owner and recorded in both
  audit logs (C1): *allowed with notice* (default — read-only sessions start without approval), *approval required*
  (every session waits for an Owner's approval) or *off* (no session starts; active sessions end at once).
- **FR-038**: The clinic app MUST open from the console in a new tab through a single-use hand-off valid for 60 seconds,
  accepted only from an allowed platform address (027 rule P4); the session MUST NOT use or create the staff member's
  own sessions or cookies.
- **FR-039**: Every request of a support session MUST be checked against the session record (active, not expired, not
  ended); ending (by the operator, the Owner, expiry, the operator's console sign-out, deactivation or role change of
  the operator, deactivation of the staff member, or *Support access* switched off) MUST refuse the next request.
- **FR-040**: A read-only session MUST be refused every change. Any support session MUST be refused: changing
  passwords, users, roles and permissions, second factors and channel connections; approving support access; file and
  data exports; campaigns. Refusals MUST carry a bilingual reason.
- **FR-041**: Every request of a support session, reads included, MUST write a clinic audit entry with the operator in
  the acting-operator field, and a platform audit entry naming the session; session start, approval, decline and end
  MUST be recorded in both logs.
- **FR-042**: The clinic app MUST show a banner during a support session (mode, operator name, end time, *End session*
  for the operator). The organisation's Owners MUST be notified in the bell and by e-mail when a session starts and MUST
  see a *Support access* page with the setting and the pending, active and past sessions (*End*, *Approve / Decline*,
  and a link to each session's entries in the clinic audit log).

**Passkeys for operators (US10)**

- **FR-043**: Platform administrators MUST be able to register one or more named passkeys (WebAuthn) bound to the
  console's address, after a fresh confirmation, and remove them; registration and removal MUST e-mail them.
- **FR-044**: At sign-in and for fresh confirmations, a passkey with user verification, bound to the console's exact
  address, MUST be accepted in place of the authenticator code; no attestation is required; a zero signature counter is
  accepted and a regression only flagged. The authenticator remains mandatory at enrolment as the set-up and recovery
  factor (C7).
- **FR-044a**: A platform owner MUST be able to switch the realm to *passkey required*: an operator with at least two
  passkeys may then use the authenticator code only as recovery (e-mail, platform audit entry, prompt to register a
  new passkey). Every authenticator-code sign-in by an operator who has passkeys MUST be recorded as a possible
  downgrade.

**Specialty registry and organisation specialties (US11)**

- **FR-045**: Body regions MUST have a slug, names in English and Arabic, an optional parent, a drawing anchor key and a
  sort order.
- **FR-046**: Specialties MUST have a slug, names in English and Arabic, an optional parent specialty
  (sub-specialty), body regions, status (*requested, planned, in_development, beta, partial, available, declined*),
  module keys, bilingual summary, bilingual coverage items each marked *included* or *not yet*, featured flag, sort
  order, internal notes and the operator's ratings for core fit, market size and regulatory risk (0–5 each).
- **FR-047**: A specialty MUST become *available* or *partial* only when it lists module keys and each exists in the
  registry; each status change MUST be recorded with a note.
- **FR-048**: When a specialty moves to *beta* or *available*, the operator MUST be able to notify, by e-mail in their
  language, the requesters who gave the *notify me of progress* consent, have not withdrawn it and have not been erased;
  each e-mail MUST say how to stop these notices (reply "stop" or contact support) and the operator MUST be able to
  record the withdrawal; a one-click unsubscribe link arrives with feature 029's public endpoints (research R11).
- **FR-049**: Each organisation MUST have one or more specialties (one primary), chosen among *available*, *partial* or
  *beta* specialties by platform owners and support; provisioning MUST set Dentistry for dental clinics; existing
  organisations MUST get Dentistry as primary.
- **FR-050**: A starter registry MUST be seeded (head-and-neck regions down to mouth and teeth; Dentistry *available*
  with its sub-specialties; a few common specialties as *requested*), every text editable; publishing to the public
  site is 029 and waits for the owner's clinical review (decision D18).

**Leads and requests (US12)**

- **FR-051**: A lead MUST record source (*demo_request, specialty_request, trial, manual, referral*), contact (name,
  clinic name, role, city, country, phone, e-mail, preferred language), interest (specialty or free text, plan interest,
  branches, staff size), three separate consents — contact, marketing, notify of progress — each with time, consent-text
  version and withdrawal time (C8), the lawful basis (*consent, own request, legitimate interest*) with where the
  contact came from and who entered it, attribution (campaign source / medium / name, landing path, first specialty
  explored), assigned operator, status and last activity time.
- **FR-052**: Lead status MUST follow *new → contacted → qualified → demo_scheduled → trial → won*, with *lost* (reason
  required) and *nurture* reachable from any open status and *nurture → contacted*; *won* is final. Every change, note,
  call, assignment, request and conversion MUST be a timeline event with operator and time.
- **FR-053**: Leads MUST be de-duplicated on the normalised e-mail and on the phone canonicalised with the lead's country
  (013 rules): a new submission matching an open lead MUST attach to it as an event; a manual entry MUST show the match
  and offer to open it; a submission matching different leads by e-mail and phone MUST attach to the e-mail match and
  flag the pair.
- **FR-054**: Specialty requests (specialty or free text, body region, design-partner interest, notify-on-progress) and
  demo requests (preferred slot, channel *call / WhatsApp / video*, status *requested → scheduled → done / no_show /
  cancelled*, scheduled time) MUST attach to a lead; at most one specialty request per lead and specialty (a repeat is an
  event).
- **FR-055**: Platform owners and support MUST be able to merge two leads: the surviving lead keeps every request,
  event and the earliest attribution; the other keeps no personal data and points to the survivor.
- **FR-056**: Platform owners MUST be able to erase a lead on request, with a fresh confirmation: name, contact details,
  notes and free text removed; source, specialty, country, dates and status kept for counts; an erasure event without
  personal data recorded; an erased lead cannot be edited and is never matched again.
- **FR-056a**: A daily run MUST anonymise, through the same path, every lead that never became a clinic and has had no
  activity for 24 months; leads due within 30 days MUST be listed in the console so an operator can act first.
- **FR-057**: Converting a lead MUST open the create-clinic form pre-filled with its details and link the lead to the
  created organisation (status *trial* when created as a trial, *won* when created or later activated as active).
  Creating a trial clinic without a lead MUST create a lead with source *trial*.
- **FR-058**: A lead's phone MUST offer a WhatsApp click-to-chat link; leads MUST be exportable as CSV by platform
  owners with a fresh confirmation (erased leads excluded, 024 formula guard, recorded).
- **FR-059**: Lead, request and registry operations MUST be available as services the 029 public endpoints will call,
  with the same de-duplication, consent and attribution rules.

**Specialty demand and funnel (US13)**

- **FR-060**: The demand view MUST list each specialty with status, requests in the last 30 days and in total (distinct
  leads), qualified requests (leads at *qualified* or later), design-partner offers, countries, trend (last 30 days vs
  the 30 before) and a score; rows MUST open the underlying leads; free-text requests MUST be listed separately with a
  *Map to specialty* action.
- **FR-061**: The score MUST apply the PRODUCT_VISION §7.3 weights — qualified requests 35 %, core fit 25 %,
  design-partner offers 20 %, market size 10 %, regulatory risk 10 % (lower risk scores higher) — measured factors
  scaled against the highest specialty, rated factors from the 0–5 ratings; unrated factors count as zero and are
  marked *not rated*.
- **FR-062**: The funnel view MUST show, for a chosen period, how many leads reached each status and the clinic
  milestones of converted leads (trial started, first appointment booked, activated), the conversion rate between
  consecutive steps and the step with the biggest drop, filterable by country, specialty, source, campaign and language.
  Visitor steps (site visits, journey started, specialty selected) are reserved for 029.

**Announcements (US14)**

- **FR-063**: An announcement MUST have a title and body in English and Arabic, a severity (*info, warning, critical*),
  an audience (all organisations, or any combination of plans, specialties and chosen organisations), a role audience
  (everyone, or Owners and Admins), a start and end time, and a dismissible flag; platform owners and support MUST be
  able to create, edit and end announcements.
- **FR-064**: Active announcements MUST appear in the clinic bell of matching organisations, in the user's language,
  through the existing alerts seam; a dismissed announcement MUST not show again to that user; a critical announcement
  MUST also show as a banner until its end time.

**Platform permissions, audit and cross-cutting**

- **FR-065**: The platform permission matrix MUST be extended and replayed by tests: plans write (owner); plan change
  and limit overrides (owner, finance); feature switches (owner); trial extension (owner, support, finance); activation
  (owner, finance); registry write (owner); organisation specialties (owner, support); leads read (all roles); leads
  write, merge (owner, support); leads erase and export (owner); demand and funnel read (all roles); announcements write
  (owner, support); read-only support sessions (owner, support); full support sessions (owner); clinic factor reset
  (owner, support); own passkeys (all roles).
- **FR-066**: Every new platform route MUST pass the 027 chain (allowed address, platform session, matrix, validation)
  and write a platform audit entry; plan change, limit override, switch change, trial activation, support session start,
  clinic factor reset, lead erasure, lead export, passkey registration and removal, and the *passkey required* switch
  MUST need a fresh confirmation (027 rule P5).
- **FR-067**: New clinic permissions MUST be added to the §20 matrix and replayed: *support access* (Owner: read,
  change the setting, approve, end); *plan and usage* (Owner, Admin: read); one's own second factor (every signed-in
  user).
- **FR-068**: A two-organisation suite MUST cover every clinic route added or changed by this feature; entitlement
  hiding MUST be tested in the clinic app (menus, tabs, routes) as well as on the server.
- **FR-069**: No lead data, plan data or registry data MUST be visible to clinic users except their own plan, limits,
  usage, specialties and announcements; no console screen MUST show patient data outside a support session (027 rule
  P19).
- **FR-070**: Every new string MUST exist in English and Arabic; new settings (trial length, trial grace, relying-party
  name for passkeys) MUST be validated at start-up and documented in App. B.

### Key Entities *(include if feature involves data)*

- **Plan**: code, names EN/AR, monthly and yearly price (SAR), limits, module keys, public flag, sort order, status;
  history of changes.
- **Organization** (changed): plan reference (replacing the free label), trial end date, specialties, *Support access*
  setting, "second factor required for everyone" setting; status history gains a cause (*operator, trial ended*) and
  trial, extension and activation entries.
- **Limit override**: organisation, limit, value or unlimited, reason, end date, operator.
- **Module** (registry in code): key, names EN/AR, permission resources, specialty or core, essential flag.
- **Feature switch**: key, description EN/AR, global state, scheduled start; **per-organisation switch**: organisation,
  key, on / off, reason, end date, operator.
- **Clinic user second factor** (on the user): encrypted secret, last accepted step, hashed recovery codes, enrolled at.
- **Support session**: operator, organisation, staff member acted as, mode (read-only / full), ticket reference,
  reason, requested at, approved or declined by and at, started, expires, ended at, by whom and why.
- **Operator passkey**: administrator, name, credential id and public key, sign counter, backup flags, created and last
  used; realm setting *passkey required*.
- **Body region**: slug, names EN/AR, parent, anchor key, sort order.
- **Specialty**: slug, names EN/AR, parent, body regions, status and status history, module keys, summary and coverage
  EN/AR, featured, sort order, notes, ratings.
- **Organization specialty**: organisation, specialty, primary flag.
- **Lead**, **lead event**, **specialty request**, **demo request**: as FR-051 to FR-057.
- **Announcement**: title and body EN/AR, severity, audience, role audience, window, dismissible, author;
  **announcement dismissal**: announcement, user.
- **Audit log entry** (existing): acting-operator reference now filled during support sessions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With two clinics, 100 % of the row-level contract tests return nothing of the other clinic from an
  unfiltered query and every cross-clinic write is refused by the database.
- **SC-002**: A plan, switch, override or specialty change reaches every open session of the clinic within 60 seconds;
  100 % of non-entitled routes are refused and 0 non-entitled menu entries, tabs or buttons are shown (automated test).
- **SC-003**: 100 % of creations beyond a limit are refused with the limit, the usage and an upgrade hint, including
  under concurrent attempts; 0 records are deleted or deactivated by a downgrade.
- **SC-004**: An operator creates a trial clinic, extends it and activates it in at most 3 clicks each from the clinic
  page.
- **SC-005**: 100 % of Owner and Admin sign-ins require a second factor, on every plan.
- **SC-006**: 100 % of support-session requests appear in both audit logs with the operator; 0 changes succeed in a
  read-only session; 0 full sessions start without an Owner's approval.
- **SC-007**: A clinic Owner sees that support is inside their clinic within one minute of the session starting.
- **SC-008**: A duplicate lead (same e-mail or same phone in any format) is caught 100 % of the time; an erased lead
  contains 0 personal fields.
- **SC-009**: The demand view's counts equal the raw request counts for every specialty (automated reconciliation).
- **SC-010**: An announcement reaches every user of every matching clinic within one minute of its start and no user
  outside its audience.
- **SC-011**: The 026 performance budgets hold with row-level security and entitlement checks enabled.

## Assumptions

- Prices and limits of the seeded plans are placeholders (decision D4 open); the trial length (14 days) and trial
  content (Clinic-tier, no card) follow the roadmap's D5 recommendation and are configuration, not code.
- The second factor becomes mandatory for the pilot clinic's Owners and Admins at their first sign-in after release
  (C5); the release notes and the first-day guide say so.
- Existing organisations (the pilot clinic and demo organisations) move to the Enterprise placeholder plan (every
  module, no limits) with Dentistry as their primary specialty, so nothing they use today disappears.
- Leads in this feature are entered by operators or by the sales-led trial flow; the public forms that create them
  automatically are feature 029, which calls the services defined here.
- The operator team is small (fewer than 20); leads number in the low thousands in the first year.
- The upgrade hint points to the platform's support contacts from 026 (`SUPPORT_PHONE`, `SUPPORT_WHATSAPP`,
  `SUPPORT_EMAIL`) until self-service plan changes arrive with 030.
- Out-of-band identity checks before resetting an Owner's factor are a support procedure (runbook), not software.
- Row-level security covers every table carrying clinic data (C6); only global tables are exempt, listed explicitly.
- Passkeys need a browser with WebAuthn support; every supported console browser has it.
