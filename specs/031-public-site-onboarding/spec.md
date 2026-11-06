# Feature Specification: Public Site, Specialty Journey and Self-Service Onboarding

**Feature Branch**: `031-public-site-onboarding`

**Created**: 2026-10-19

**Status**: Draft

**Input**: User description: "Public site, specialty journey and self-service onboarding — implements MVP Spec §26 part 2
(public endpoints GET /api/public/specialties, GET /api/public/plans, POST /api/public/specialty-requests, POST
/api/public/demo-requests, POST /api/public/signup, POST /api/public/signup/verify, POST /api/public/invitations/accept,
rate-limited by address and contact, bot-protected on writes, validated, never echoing submitted data; tenant provisioning
through provisionTenant; onboarding checklist; staff invitations by single-use link) and §6 (an invitation is accepted like
rule 10's password reset and signs the user in); covers phases.md Phase 8 'Public API' and 'Public site' (increment A)
and Phase 9 'Self-service sign-up', 'Onboarding checklist' and 'Staff invitations' (increment B). Increment A: an
Arabic-first bilingual static site in landing/ (Astro + React islands, shared packages/ui tokens and Cairo; Arabic at /,
English at /en/, hreflang) with the specialty journey of LANDING_PAGE_SPEC §2–§6, honest statuses from the 028
registry, specialty and demo request forms creating leads, static specialty pages, classic sections, pricing from public
plans, FAQ, legal pages, privacy-first funnel analytics. Increment B: sign-up with verification, specialty pre-filled
(only available or partial), provisionTenant (trial), onboarding checklist, invitations, first appointment within 15
minutes. Lighthouse ≥ 90 (performance, accessibility, SEO) on mobile in both languages; no claim the product cannot back
(LANDING §14). Owner instruction 2026-10-19: build and merge; open decisions as flagged placeholders (brand name and
domain D12, prices D4, legal texts, clinical review of coverage D18)."

## Context

Feature 028 built the specialty registry (body regions, specialties with honest lifecycle statuses and bilingual
coverage), leads with consents and attribution, specialty and demo requests, demand and funnel views — all used only by
operators in the console. Clinics are still created by an operator. This feature opens the front door: a public site
where a doctor discovers how the system fits their specialty (and asks for it when it does not yet), books a demo, or
starts a trial on their own; and the first minutes inside the app that get a new clinic to its first appointment.

Every open owner decision is a **flagged placeholder**: the brand name and domain come from configuration (D12);
prices come from the public plans the operator already maintains (placeholders until D4); legal pages carry a visible
*pending legal review* notice; dental sub-specialty coverage is shown as the registry holds it, and the registry's
publishing switch for each specialty records the clinical review (D18).

## Clarifications

### Session 2026-10-19

Answers chosen by the agent on the owner's instruction to proceed without stopping, after checking current practice
(self-hosted proof-of-work challenges with HMAC-signed puzzles as the privacy-first bot check, no third-party calls or
cookies; verification links commonly valid 24–72 hours, short windows causing abandonment; LANDING_PAGE_SPEC §15 and
constitution 1.3.0 already fix Astro + React islands and the 2D SVG anatomy for v1).

- Q: What protects the public write forms from bots without a third-party service? → A: A self-hosted proof-of-work
  challenge: the server issues a signed puzzle, the visitor's browser solves it in the background (about a second), the
  server checks the signature, the answer and that the puzzle was not used before. No cookies, no outside calls.
- Q: How is a sign-up verified? → A: By a single-use e-mail link valid 24 hours (a new link can be asked for); the
  mobile number is recorded but not verified by SMS in this feature.
- Q: How long is a staff invitation valid? → A: 72 hours, single use; the inviter can send a new link, which replaces the
  old one.
- Q: What does the visitor analytics store? → A: Anonymous first-party events (event name, a few non-personal
  properties, a random per-tab session id, language, page) — no cookies, no IP address, no personal data; kept 13
  months; shown as the visitor steps of the console funnel.
- Q: Where does sign-up live? → A: In the clinic app's own address (`/signup`, `/signup/verify`), so the new Owner is
  signed in there directly; the public site links to it.
- Q: What can a visitor whose specialty is not available do at sign-up? → A: Sign-up offers only specialties marked
  *available* or *partial*; any other choice turns the form into *Request my specialty*.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Explore specialties with honest statuses (Priority: P1)

A dentist opens the site in Arabic, is greeted ("Hi, Doc."), chooses *Explore the body* or *Browse all specialties*,
picks Periodontics and sees what is included today and what is not yet; a dermatologist picks Dermatology and sees "We're
not there yet" with *Request my specialty*.

**Why this priority**: The journey is the site's reason to exist and the source of demand data.

**Independent Test**: Open `/` and `/en/`; pick a specialty by body region and by list; each status shows its screen;
the selection is in the address; every available / partial / beta specialty also has its own page.

**Acceptance Scenarios**:

1. **Given** the home page, **When** it opens, **Then** the greeting text is in the first paint and *Skip intro* is visible.
2. **Given** the explorer, **When** the visitor selects *Mouth & teeth*, **Then** Dentistry and its sub-specialties appear with status chips.
3. **Given** an available specialty, **When** it is selected, **Then** "This is your clinic" shows with the tour and trial/demo actions.
4. **Given** a partial specialty, **When** it is selected, **Then** *Included today* and *Not yet* lists show from the registry.
5. **Given** a requested specialty, **When** it is selected, **Then** "We're not there yet" shows with *Request my specialty*.
6. **Given** a specialty selected, **When** the address is shared, **Then** opening it shows the same specialty.
7. **Given** a browser without JavaScript, **When** the home page opens, **Then** the greeting and the full specialty list still work.

---

### User Story 2 - Request a specialty or a demo (Priority: P1)

The dermatologist fills the short request form (name, role, country, phone or e-mail, consent) and sees "Thanks —
you're on the list"; an operator sees the request as a lead with the consent text version and where the visitor came
from. A clinic owner books a demo the same way.

**Why this priority**: Demand capture and sales leads are increment A's measurable outcome.

**Independent Test**: Submit both forms; the lead, its request and its consents appear in the console; a second identical
request within 30 days says "already on the list"; too many submissions from one address are refused politely.

**Acceptance Scenarios**:

1. **Given** the request form, **When** it is submitted valid, **Then** a thank-you message shows and nothing typed is echoed back.
2. **Given** a submitted request, **When** an operator opens leads, **Then** the lead shows source, specialty, consents with text version and attribution.
3. **Given** the same contact and specialty within 30 days, **When** submitted again, **Then** it attaches to the same lead and says "already on the list".
4. **Given** a bot without a solved challenge, **When** it posts the form, **Then** the request is refused.
5. **Given** many submissions from one address, **When** the limit is passed, **Then** the visitor is told to try again later.
6. **Given** a marketing e-mail to a lead, **When** the lead follows its unsubscribe link, **Then** the marketing consent is withdrawn and recorded.

---

### User Story 3 - Read the product page, pricing and legal pages (Priority: P2)

A clinic manager scrolls past the journey to the value points, feature blocks, security overview, pricing (from the
public plans), FAQ and the legal pages, in either language, on a phone.

**Why this priority**: The classic page converts visitors who skip the journey and is what search engines index.

**Independent Test**: Every section renders in both languages; prices match the console's public plans; legal pages show
the pending-review notice; Lighthouse mobile scores ≥ 90 for performance, accessibility and SEO on `/` and `/en/`.

**Acceptance Scenarios**:

1. **Given** the classic page, **When** it renders, **Then** pricing lists the public plans with their names, prices and limits.
   > **Amended 2026-11-06 (DOC-02):** the listed prices are VAT-exclusive (032 FR-027) and the page says only that prices are indicative (`landing/src/i18n/en.ts:164`), so checkout shows a higher VAT-inclusive total. Owner decision needed: add "excluding 15 % VAT" (en and ar) to the pricing table and FAQ, or publish VAT-inclusive amounts.
2. **Given** any page, **When** its HTML is read, **Then** it has a title, description, canonical and Arabic/English alternates.
3. **Given** the site, **When** crawled, **Then** a sitemap lists every page and the request thank-you state is not indexed.
4. **Given** any page text, **When** reviewed, **Then** no forbidden claim appears (ZATCA, NPHIES, HIPAA, unbuilt specialties, mobile apps, Hijri calendar, hosting country).

---

### User Story 4 - Start a free trial on my own (Priority: P1)

A dentist clicks *Start free trial*, fills clinic name, own name, work e-mail, mobile, password, country, city and
specialty (pre-filled from the journey), accepts the terms, opens the verification e-mail and lands signed in to a new
trial clinic ready to use.

**Why this priority**: Self-service sign-up is milestone M4's headline outcome.

**Independent Test**: Sign up with a new e-mail, follow the link, arrive signed in as the Owner of a trialing clinic
with the chosen specialty, its main branch, roles, catalogue, templates and services.

**Acceptance Scenarios**:

1. **Given** the sign-up form, **When** it is submitted valid, **Then** "check your e-mail" shows and a verification e-mail is sent.
2. **Given** the verification link, **When** it is opened within 24 hours, **Then** the clinic is created as a trial and the Owner is signed in.
3. **Given** a used or expired link, **When** opened, **Then** a clear message offers a new link.
4. **Given** an e-mail already owning a clinic, **When** used to sign up, **Then** the visitor is told to sign in instead (no account detail is revealed beyond that).
5. **Given** a specialty that is not available or partial, **When** chosen, **Then** the form becomes *Request my specialty*.
6. **Given** a new trial clinic, **When** an operator opens leads, **Then** a lead linked to the clinic exists with source *trial*.

---

### User Story 5 - Get to the first appointment fast (Priority: P2)

The new Owner sees a checklist on the dashboard — clinic profile, hours and rooms, services, invite staff, billing
settings, messaging, first patient and first appointment — each a link to the existing screen, ticking itself as the
work is done.

**Why this priority**: Activation is what turns a trial into a paying clinic; the target is a first appointment within 15
minutes of sign-up.

**Independent Test**: In a new trial clinic each item starts open, links to its page, ticks when done, and the card can be
hidden once everything required is done.

**Acceptance Scenarios**:

1. **Given** a new clinic's Owner, **When** the dashboard opens, **Then** the checklist shows with every item open.
2. **Given** an item, **When** its link is clicked, **Then** the matching existing screen opens.
3. **Given** the first appointment booked, **When** the dashboard reloads, **Then** the item is ticked and the elapsed minutes since sign-up are recorded.
4. **Given** all required items done, **When** the Owner hides the card, **Then** it stays hidden.

---

### User Story 6 - Invite my staff (Priority: P2)

The Owner invites a receptionist and a doctor by e-mail with their roles; each receives a link, sets a password and
lands signed in.

**Why this priority**: A clinic is not usable by one person; inviting avoids the Owner choosing other people's passwords.

**Independent Test**: Invite a user; they appear as *Invited*; the link sets a password and signs them in; the link
works once; resending replaces the link.

**Acceptance Scenarios**:

1. **Given** Users, **When** the Owner invites someone, **Then** they appear as *Invited* and an e-mail with a link is sent.
2. **Given** the invitation link, **When** the person sets a password, **Then** they are signed in and become *Active*.
3. **Given** a used or expired invitation, **When** opened, **Then** it explains and the inviter can send a new one.
4. **Given** the users limit of the plan, **When** an invitation would pass it, **Then** it is refused with the plan message.

---

### User Story 7 - See visitors in the funnel (Priority: P3)

An operator opens the funnel and sees, before the lead steps, how many visitors started the journey, chose a
specialty, saw a fit or asked for a specialty, opened the tour and clicked a call to action.

**Why this priority**: Completes the funnel 028 reserved; useful but not blocking sales.

**Independent Test**: Visit and click through the site; the funnel's visitor steps count the events for the period.

**Acceptance Scenarios**:

1. **Given** site visits, **When** the funnel opens, **Then** visitor steps show counts per step for the period and language.
2. **Given** an event, **When** stored, **Then** it holds no personal data and no IP address.

---

### Edge Cases

- **JavaScript off / old browser**: the greeting, the specialty list and static specialty pages work; forms explain
  that the bot check needs JavaScript and offer the WhatsApp contact instead.
- **Reduced motion**: no animation; the journey steps appear at once.
- **Registry change**: the site shows the snapshot from its last build; a rebuild picks up changes (the operator
  console offers no live preview — documented).
- **Specialty with fewer than 10 qualified requests**: no request count is shown.
- **Declined specialty**: never shown on the site.
- **Duplicate sign-up**: a second sign-up with the same pending e-mail replaces the pending one; an e-mail that already
  owns a clinic is told to sign in.
- **Verification link opened twice**: the second time says the clinic already exists and links to sign-in.
- **Provisioning fails after verification**: nothing is left half-made (provisioning is all or nothing) and the visitor
  sees a reference to quote to support.
- **Invitation to an e-mail that already has an account**: refused with "already a user" (one identity per e-mail until
  feature 034).
  > **Amended 2026-11-06 (DOC-02):** superseded by feature 035 (identity memberships, not 034): only a member of the same clinic is refused (`server/src/modules/user/user.service.ts:169`); a person with an account elsewhere is invited as a pending membership (MVP §6 rule 32).
- **Trial limits**: a trial clinic has the trial plan's limits; invitations and providers count toward them.
- **Challenge reused or expired**: refused; the form gets a fresh challenge automatically.
- **Offline while submitting**: the form keeps the typed values and says the connection dropped.

## Requirements *(mandatory)*

### Functional Requirements

**Public API (increment A)**

- **FR-001**: The system MUST offer public, unauthenticated reads of the specialty registry (regions, non-declined
  specialties with status, bilingual names, summaries, coverage, parent/children, featured flag, order, and a request
  count only when it is at least 10 qualified requests) and of the public plans (bilingual names, prices, currency,
  limits, module labels).
- **FR-002**: The system MUST accept public specialty requests and demo requests that create or attach to a lead through
  the existing lead rules (de-duplication, consents with text version, attribution, lawful basis *own request*).
- **FR-003**: Every public write MUST require a solved, unexpired, unused proof-of-work challenge issued by the server.
- **FR-004**: Public writes MUST be limited per client address and per contact (e-mail / phone), answering with a
  translated "try again later" and the waiting time.
- **FR-005**: Public responses MUST NOT echo submitted personal data; errors name fields only.
- **FR-006**: Each lead marketing e-mail MUST carry a one-click unsubscribe link that withdraws the marketing consent
  without signing in and records a lead event.
- **FR-007**: Public endpoints MUST be readable by the public site's origin only for browser calls (CORS allow-list) and
  record operator-relevant actions (lead created/attached) as lead events, not as personal-data logs.

**Public site (increment A)**

- **FR-008**: The site MUST be a static, Arabic-first bilingual site (Arabic at `/`, English at `/en/`) with alternates,
  canonical links, a sitemap and robots rules, using the shared design tokens and the self-hosted Cairo font.
- **FR-009**: The journey MUST offer the greeting with *Skip intro*, *Explore the body* (an accessible 2D region drawing,
  keyboard- and touch-operable) and *Browse all specialties*, the status screens of LANDING_PAGE_SPEC §5–§6.2, the
  specialty request form, a guided tour for available specialties and the conversion card, with the selected specialty
  kept in the address.
- **FR-010**: Every specialty with status *available*, *partial* or *beta* MUST have its own static page per language.
- **FR-011**: The classic page MUST show value points, feature blocks, a specialties grid, security overview, pricing from
  the public plans, FAQ and a final call to action; legal pages (privacy, terms, data processing, cookies,
  sub-processors) MUST exist in both languages with a visible *pending legal review* notice.
  > **Amended 2026-11-06 (DOC-02):** the legal pages are still drafts (`landing/src/i18n/en.ts:250`) while sign-up already accepts `terms_version` (default `2026-10-19`, `server/src/config/env.ts:334`; checked in `server/src/modules/signup/signup.service.ts`) and `SIGNUP_ENABLED` defaults to true (`env.ts:312`). `docs/operations/go-live-checklist.md:131` decides `SIGNUP_ENABLED` but has no legal-review gate; the open item is `docs/todo-later.md:724`. Owner decision: add the gate (legal texts reviewed, `TERMS_VERSION` / `CONSENT_TEXT_VERSION` bumped, then sign-up on) and keep self-service sign-up off until then.
- **FR-012**: The brand name, domain addresses and support contacts MUST come from configuration (placeholder until D12).
- **FR-013**: The site MUST honour reduced motion, work without JavaScript for reading, and keep the explorer and forms
  as islands loaded after first paint.
- **FR-014**: The site MUST NOT contain any claim from the LANDING §14 guardrail list; a build check MUST fail on those
  phrases.
- **FR-015**: Site analytics MUST be first-party, cookie-free, anonymous events (no personal data, no IP address) sent to
  the public API; the console funnel MUST show the visitor steps from them.

**Sign-up and onboarding (increment B)**

- **FR-016**: The clinic app MUST offer a public sign-up form: clinic name (English, optional Arabic), owner first and last
  name, work e-mail, mobile, password (§6 rule 7 strength and weak-password list), country, city, specialty (pre-filled
  from the journey; only *available* or *partial* selectable), acceptance of terms and privacy (versioned), bot check.
- **FR-017**: A valid sign-up MUST store a pending sign-up (password stored only as a hash) and send a single-use
  verification link valid 24 hours; asking again replaces the link.
- **FR-018**: Opening a valid link MUST provision the clinic through the existing provisioning routine as a **trial**
  with the chosen specialty, set the Owner's password from the sign-up, create a lead (source *trial*) linked to the
  clinic, and sign the Owner in.
- **FR-019**: An e-mail that already belongs to a user MUST NOT create a clinic; the visitor is told to sign in.
- **FR-020**: The dashboard MUST show Owners and Admins of a clinic an onboarding checklist computed from the clinic's
  data: profile (logo or VAT number set), working hours, at least one room, services, at least one invited or added
  staff member, billing settings saved, a messaging channel connected (optional item), first patient, first appointment
  — each linking to its existing screen; hideable once the required items are done.
- **FR-021**: The time from sign-up to the first appointment MUST be recorded for the funnel (minutes).
- **FR-022**: Users Write holders MUST be able to invite a person (name, e-mail, roles, provider flag); the person is
  created as *invited* (cannot sign in), counted in the plan's user limit, and receives a single-use link valid 72 hours;
  resending replaces the link; cancelling an invitation deactivates the invited user.
- **FR-023**: Accepting an invitation (valid link + a strong password) MUST activate the user and sign them in, like a
  password reset (§6 rule 10); a used or expired link explains and offers nothing else.
- **FR-024**: All new strings MUST exist in English and Arabic; all public screens MUST follow RTL in Arabic.

### Key Entities

- **Public challenge**: a signed puzzle (random salt, difficulty, expiry); used once.
- **Pending sign-up**: e-mail, clinic and owner details, password hash, country, city, specialty, terms version,
  verification token hash, expiry, attribution; removed when verified or expired.
- **Invitation**: a user in status *invited* plus a single-use token hash with expiry; who invited and when.
- **Site event**: event name, allowed properties (non-personal), anonymous session id, language, path, day; kept 13
  months.
- **Onboarding state**: per clinic, sign-up time, first-appointment time, checklist hidden flag (the item states are
  computed from existing data).
- **Lead** (existing, 028): gains source *trial* links from sign-ups and the unsubscribe event.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Lighthouse mobile scores ≥ 90 for performance, accessibility and SEO on the Arabic and English home pages.
- **SC-002**: A specialty or demo request submitted on the site appears in the console as a lead with consent text
  version and attribution, 100 % of the time.
- **SC-003**: A new visitor goes from *Start free trial* to a signed-in trial clinic in under 3 minutes (excluding
  e-mail delivery time).
- **SC-004**: A new clinic books its first appointment within 15 minutes of sign-up following the checklist (agent
  timing recorded in quickstart; owner's five-tester median is an owner item).
- **SC-005**: Zero forbidden claims on the site (build check) and zero personal data in site events (test).
- **SC-006**: 100 % of public write attempts without a valid challenge, or over the address/contact limits, are refused.

## Assumptions

- The public site is served as static files on its own address (apex / `www`); the API keeps answering `/api/public/*`
  on the app address with CORS for the site's origin.
- Specialty and plan data are inlined at build time; a console change needs a site rebuild (a documented deploy step);
  live revalidation is out of scope.
- Tour images are illustrative screens drawn from the design system until the owner records real screenshots from the
  demo clinic (owner item).
- SMS verification, a sandbox demo tenant, 3D anatomy and A/B testing of the greeting are out of scope.
- Trial plan = the existing *Clinic* plan with `TRIAL_DAYS` (028); subscription billing is feature 032.
- One identity per e-mail (memberships are feature 034): sign-up and invitations refuse an e-mail that already has a user.
  > **Amended 2026-11-06 (DOC-02):** memberships are feature 035, and invitations no longer refuse a known person elsewhere (`server/src/modules/user/user.service.ts:168-181`, MVP §6 rule 32); sign-up still answers `sign_in_instead` for a known e-mail (`server/src/modules/signup/signup.service.ts`).
