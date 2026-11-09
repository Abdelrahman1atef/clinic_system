# Feature Specification: Identity and Memberships

**Feature Branch**: `035-identity-memberships`

**Created**: 2026-10-22

**Status**: Draft

**Input**: User description: "Identity and memberships — implements MVP Spec §6 (new rules 28–33; amendment v1.31 — v1.30
is feature 034) and §5 (the User row becomes a membership of one person in one clinic; new platform-level Identity entity
holding the sign-in e-mail, password, second factor and lock-out), per docs/saas-docs architecture §4.2 / ADR-004 (D17).
One person signs in once and may hold memberships in several clinics, each with its own roles, branch, status,
preferences, plan seat, tokens and audit trail; after the password (and factor) the session opens the only active
membership, else the clinic of the address in use (034), else the last-used one, else a clinic chooser (single-use
selection, 5 minutes); switching clinic issues a new session and ends the current one on that browser; a password change
or reset ends every membership's sessions; inviting a known e-mail creates a pending membership accepted by signing in;
creating staff with a known e-mail is refused in favour of an invitation; changing the sign-in e-mail only while the
identity has a single membership; the console groups staff by person and the platform owner resets a shared factor;
deleting a clinic anonymises the identity only when no other membership remains. Migration copies every user into an
identity with the same id, per-clinic e-mail uniqueness, old sign-in columns kept unread, a check tool and a tested
rollback. Covers phases.md Phase 10 'Identity memberships'."

## Placeholders pending the owner

| Decision | Built now | Pending |
|---|---|---|
| Who may hold memberships in several clinics | Anyone invited by a second clinic (doctors working in two clinics are the main case) | The owner may later restrict it per plan |
| Sign-in e-mail changes | The person changes their own sign-in e-mail with their password; a clinic changes a staff member's e-mail only while that person belongs to no other clinic | Review once real multi-clinic staff exist |
| Clean-up of the old sign-in columns on staff rows | Kept, no longer read (reversible deploy) | A later migration drops them after the pilot |

## Clarifications

### Session 2026-10-22

Auto-answered after checking common practice (owner rule: pick the recommendation once best practice and edge cases are
verified — Slack, Notion and Google Workspace multi-workspace sign-in; OWASP session-management guidance); listed for the
owner's review.

- Q: When a person belongs to several clinics, which one opens after sign-in? → A: On a clinic's own address (034), that
  clinic directly. On the main address, the clinic used last, with a one-click *Switch clinic* in the account menu; a
  chooser appears only when no clinic was used before or the last one can no longer be opened.
- Q: Does switching clinic keep the other clinic's session? → A: No. Switching issues a new session for the chosen
  membership and ends the previous one on that browser (one session per browser and address); other devices are not
  affected. A session always belongs to exactly one clinic.
- Q: Where do the password and the second factor live? → A: On the person (the identity) — one password and one
  authenticator across clinics. Whether a second factor is asked stays a per-clinic, per-role rule (§6 rule 22).
- Q: Who may reset a person's second factor when they belong to several clinics? → A: The person (with a recovery code)
  or, when the person belongs to one clinic only, that clinic's Owner (§6 rule 26 applies). When the person belongs to
  several clinics, no single clinic may weaken the person's protection in the others: the platform owner resets it from
  the console after the identity check, and every clinic of the person records it.
- Q: What happens when a clinic invites an e-mail that already has an identity? → A: The invitation creates a pending
  membership; the person opens the link, signs in with their existing password (and factor) and accepts; the membership
  becomes active. Expiry (72 hours) or decline removes the pending membership and leaves the identity untouched.
  > **Amended 2026-11-06 (DOC-02):** not built. There is no decline action and no sweeper: the invitation expires only as a Redis key (`server/src/modules/user/user.invitation.ts:8-15`), and the `invited` row stays and keeps holding a plan seat (`server/src/modules/limit/limit.repository.ts:65-68`) until the clinic re-sends, the person accepts, or the clinic deactivates it. MVP rule 32 makes no removal promise. Owner decision: build an expiry sweeper or a decline action, or accept this behaviour.
- Q: What happens to the identity when one clinic deactivates the person or the clinic is deleted (034)? → A: Only that
  membership is deactivated or anonymised; the identity and its other memberships stay. An identity whose last membership
  is anonymised is anonymised too.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — A doctor who works in two clinics signs in once (Priority: P1)

Dr. Yara works at Smile Dental on Sundays and Bright Clinic on Wednesdays. She has one e-mail and one password. After
signing in she lands in the clinic she used last; *Switch clinic* in her account menu lists the other one and opens it in
one click with a fresh session. Each clinic sees only its own data and its own roles for her.

**Why this priority**: it is the reason for the feature — today a second clinic cannot add a person whose e-mail is
already used anywhere.

**Independent Test**: two clinics, one identity with a membership in each; sign in → the last-used clinic opens; switch →
the other clinic opens; every request after the switch reads only the second clinic's data.

**Acceptance Scenarios**:

1. **Given** an identity with one active membership, **When** it signs in, **Then** the session opens in that clinic as
   today (no chooser, no extra step).
2. **Given** an identity with two active memberships and a last-used clinic, **When** it signs in on the main address,
   **Then** the last-used clinic opens and the account menu offers *Switch clinic*.
3. **Given** the same identity and no usable last-used clinic, **When** it signs in, **Then** a chooser lists both clinics
   (name, logo, roles) and choosing one opens the session there; the chooser expires after 5 minutes and can be used once.
4. **Given** a session in clinic A, **When** the person switches to clinic B, **Then** a new session for the clinic-B
   membership starts, the clinic-A session on this browser ends, and the screen reloads in clinic B.
5. **Given** a clinic-A session, **When** it is used for any clinic-B record, **Then** the answer is the same as for any
   foreign record today (not found / refused).
6. **Given** a sign-in on clinic B's own address, **When** the identity has a membership in B, **Then** that membership
   opens directly (no hand-over); **When** it has none, **Then** the 034 hand-over sends the person to one of their own
   clinics.
7. **Given** a clinic that requires a second factor for Owners, **When** an Owner of that clinic chooses or switches to
   it, **Then** the factor is asked unless the person proved it during this sign-in.

---

### User Story 2 — A clinic adds a person who already has an account (Priority: P1)

Bright Clinic's Owner invites `yara@example.com`, already used at Smile Dental. The invitation is accepted by signing in
with the existing password; no second account is created.

**Why this priority**: without it the first story cannot happen — memberships in a second clinic come from invitations.

**Independent Test**: an identity in clinic A; clinic B invites its e-mail; accepting with the existing password makes the
person an active member of B, with A untouched.

**Acceptance Scenarios**:

1. **Given** an e-mail with no identity, **When** a clinic invites it, **Then** the flow is today's (031): the link sets a
   password and creates the identity and the membership.
2. **Given** an e-mail with an identity, **When** a clinic invites it, **Then** a pending membership is created (holding
   a plan seat, as invitations do today) and the e-mail says "You have been added to <clinic> — sign in to accept".
3. **Given** that link, **When** the person signs in with their password (and second factor if they have one), **Then**
   the membership becomes active and the session opens in the new clinic.
4. **Given** that link, **When** a wrong password is given, **Then** it counts towards the person's lock-out like any
   sign-in.
5. *(amended 2026-11-06, DOC-02: not built, see the Clarifications note above and `server/src/modules/user/user.invitation.ts:8-15`.)* **Given** a pending membership, **When** the link expires or the person declines, **Then** the pending membership is
   removed and the identity is unchanged.
6. **Given** an identity, **When** a clinic tries to create a staff member with that e-mail directly (not by invitation),
   **Then** it is refused with a message to invite the person instead (a clinic never sets the password of a person who
   already has one).

---

### User Story 3 — One password, one second factor, one lock-out for the person (Priority: P1)

**Why this priority**: two passwords for one person would defeat the feature and confuse lock-out and resets.

**Independent Test**: a person in two clinics changes the password from clinic A; sessions in both clinics end; the new
password opens both.

**Acceptance Scenarios**:

1. **Given** a person with two memberships, **When** they change or reset their password, **Then** it changes for both
   clinics and every session of both memberships ends.
2. **Given** a person with an authenticator, **When** they sign in to either clinic, **Then** the same authenticator is
   asked (where the clinic's rule asks for one).
3. **Given** a person in two clinics, **When** an Owner of one clinic tries to reset their second factor, **Then** it is
   refused with a message that platform support resets it; **When** the platform owner resets it from the console,
   **Then** every clinic of the person records the reset in its audit log.
4. **Given** repeated wrong passwords, **When** the lock-out threshold is reached, **Then** the person is locked out of
   all their clinics (the lock is per person).

---

### User Story 4 — The migration keeps every existing account and record (Priority: P1)

**Why this priority**: the change touches every staff account; nothing may be lost or need re-entry.

**Independent Test**: on a copy of production data, the check tool reports counts; after the migration every staff
member signs in exactly as before; the rollback restores the previous shape.

**Acceptance Scenarios**:

1. **Given** the existing staff, **When** the migration runs, **Then** each staff row stays as a membership with the same
   id and gets its own identity (same e-mail, password, second factor, last sign-in); every reference to staff still
   points at the same row; counts match before and after.
2. **Given** a copy of production data, **When** the check runs before the migration, **Then** it reports what would
   change (and any e-mail that differs only by letter case) and changes nothing; **When** it runs after, **Then** it
   confirms one identity per staff row and no orphan.
3. **Given** the migration, **When** the rollback runs, **Then** the previous shape is restored without data loss (as long
   as no second membership of one e-mail was created since — the rollback guide says how to resolve that first).
4. **Given** the migration, **When** staff sign in afterwards, **Then** nothing changes for them (one clinic each), and
   sessions open before the migration keep working until they expire.

---

### User Story 5 — The person manages their own sign-in (Priority: P2)

**Why this priority**: the person, not a clinic, owns the sign-in once it spans clinics.

**Independent Test**: from *My profile* the person changes the sign-in e-mail with their password; every clinic shows
the new e-mail.

**Acceptance Scenarios**:

1. **Given** a person, **When** they change their sign-in e-mail from *My profile* with their current password, **Then**
   the e-mail changes for all their clinics and the old address receives a notice.
2. **Given** a person in two clinics, **When** a clinic Owner or Admin edits that person's e-mail, **Then** it is refused
   with a message that the person changes it themselves.
3. **Given** a person in one clinic, **When** the clinic edits their e-mail (as today), **Then** it changes.

---

### User Story 6 — The operator sees people across clinics (Priority: P2)

**Why this priority**: support needs to see a person's clinics to help them and to reset a shared factor safely.

**Independent Test**: console staff search for an e-mail shows one person with both memberships.

**Acceptance Scenarios**:

1. **Given** a person in two clinics, **When** the platform owner searches staff, **Then** the person appears once with
   each membership (clinic, roles, status).
2. **Given** that person, **When** the platform owner resets the second factor (step-up, reason), **Then** the reset
   names the clinics affected and is recorded in the platform audit and in each clinic's audit.
3. **Given** a support session (028), **When** it opens a clinic, **Then** it acts within that one membership's clinic
   and never reaches the person's other clinics.

---

### Edge Cases

- A membership is deactivated in clinic A: the person still signs in to clinic B; with no openable membership left the
  sign-in answers that the account is inactive.
- A clinic is suspended (read-only) or cancelled (Owners only, read-only) or deleted (034): the membership opens as today
  per clinic status, is not offered when it cannot be opened, and the chooser shows the clinic's state.
- A deleted clinic (034): its memberships are anonymised; the identity stays when another membership exists.
- Two clinics invite the same new e-mail at once: the first accepted invitation creates the identity; the second link
  then behaves as an invitation of an existing identity.
- An invitation link of an existing identity used while signed in as another person: refused; the right person must sign
  in.
- The public sign-up (031) with an e-mail that already has an identity: the visitor is asked to sign in instead (as
  today); a new clinic for an existing person is created by signing up while signed in — out of scope here, listed for
  the owner.
- A switch during a support session: refused (a support session acts as one membership).
- Plan seat limits (028) count memberships per clinic, as today.
- A chooser link reused or older than 5 minutes: refused; the person signs in again.
- A last-used clinic that the person has since left: the next openable rule applies (chooser or the only one).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: An identity (one person) holds the sign-in e-mail (unique across the system, compared in lower case), the
  password, the second factor and recovery codes, the lock-out state, the last sign-in and the last-used membership.
- **FR-002**: A membership (today's staff row) links an identity to one organisation with that organisation's roles,
  primary branch, status, staff fields (names, phone, photo, provider flag, preferences) and plan seat; existing staff ids
  stay the membership ids and every reference to staff keeps its target.
- **FR-003**: Sign-in authenticates the identity, then opens a membership: the only openable one; else the one of the
  clinic whose address is in use (034); else the last-used one; else a chooser.
- **FR-004**: The chooser lists the identity's openable memberships (clinic name and logo, roles, state), is usable once
  and for 5 minutes, and never lists an inactive membership or one of a clinic that cannot be signed in to.
- **FR-005**: Choosing a membership applies that clinic's second-factor rule for the membership's roles before the
  session opens.
- **FR-006**: *Switch clinic* (account menu, shown only with two or more openable memberships) opens another membership
  of the same identity: a new session, the previous session on this browser ended, recorded in both clinics' audit logs;
  refused during a support session.
- **FR-007**: Sessions, permissions, preferences, support sessions, audit entries and plan seats stay per membership; a
  session never grants another membership's data.
- **FR-008**: Password change, reset and set-password apply to the identity and end every session of every membership.
- **FR-009**: The second factor belongs to the identity; a clinic's Owner may reset it only when the identity has no
  other membership (§6 rule 26 still applies); otherwise the platform owner resets it from the console (step-up, reason)
  and every clinic of the person records it.
- **FR-010**: Lock-out counts and locks per identity, including attempts made while accepting an invitation.
- **FR-011**: Inviting an e-mail that has an identity creates a pending membership; accepting requires signing in as that
  identity (password, and factor when the person has one); expiry or decline removes the pending membership.
  *(amended 2026-11-06, DOC-02: the expiry / decline removal is not built - the invited membership remains and keeps its seat, `server/src/modules/limit/limit.repository.ts:65-68`.)*
- **FR-012**: Creating a staff member directly with an e-mail that already has an identity is refused, pointing to the
  invitation.
- **FR-013**: A clinic may change a staff member's e-mail only when the identity has no other membership; the person
  changes their own sign-in e-mail from *My profile* with their password, every membership's copy follows, and the old
  address is told.
- **FR-014**: Deactivating, deleting or anonymising a membership never touches the identity's other memberships; an
  identity whose last membership is anonymised (034 deletion included) is anonymised too.
- **FR-015**: The migration creates one identity per existing staff row (identity id = staff id, so sealed second-factor
  secrets keep their binding), keeps every staff id and reference, replaces system-wide e-mail uniqueness on staff rows
  with per-clinic uniqueness, keeps the old sign-in fields on staff rows unread, and ships a check tool (before/after)
  and a tested rollback.
- **FR-016**: The console's staff search groups memberships by identity and shows each membership's clinic, roles and
  status.
- **FR-017**: Identities are platform-level records: they are read and written only by the sign-in and identity parts of
  the system through the audited cross-organisation access already allow-listed for platform data; clinic data keeps its
  per-organisation isolation unchanged.
- **FR-018**: Every new string exists in English and Arabic; every new route is guarded, validated, rate-limited where it
  is reachable before sign-in, audited, and listed in the permission and route tests.

### Key Entities

- **Identity**: the person — sign-in e-mail (unique), password, second factor and recovery codes, status, lock-out, last
  sign-in, last-used membership, anonymised date.
- **Membership** (today's staff row): identity, organisation, primary branch, status (invited / active / inactive), staff
  fields, roles, a copy of the sign-in e-mail unique within its clinic.
- **Clinic choice**: a single-use, 5-minute selection offered after the identity is proven, listing the memberships it may
  open.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person with memberships in two clinics reaches the second clinic from the first in two clicks or fewer.
- **SC-002**: Existing single-clinic staff notice no change at sign-in (no extra step, no new password).
- **SC-003**: The migration on a copy of production data keeps 100 % of staff rows, ids and references (row counts and
  reference checks identical before and after) and its rollback restores the previous shape.
- **SC-004**: Two-clinic isolation tests show zero records of clinic B reachable with a clinic-A session across every
  clinic route.
- **SC-005**: A password change ends 100 % of the person's sessions in every clinic.
- **SC-006**: Every new screen and message is available in English and Arabic.

## Assumptions

- Names and photos stay per membership (a clinic may display a person differently); only sign-in data moves to the
  identity.
- The last-used membership is updated on every successful sign-in or switch.
- Sign-in on another clinic's address keeps the 034 hand-over when the person has no membership there.
- Platform administrators (the console realm) are separate accounts and are not affected.
- Creating a new clinic for an existing person through the public sign-up is out of scope (listed in `docs/todo-later.md`).
- MVP spec amendment v1.31 adds the Identity entity to §5 and rules 28–33 to §6 before planning.
