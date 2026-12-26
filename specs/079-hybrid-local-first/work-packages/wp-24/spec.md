# WP-24 | Acquisition, onboarding and the module store

Draft downstream specification, 2026-12-26. Written against master `88198b99`. The [frozen master](../../master-plan-r3.md) §§8, 9, 26, 28-33 and 38-40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-24-onboarding-and-module-store.md) govern this package. This file is the §39 template filled for WP-24. Nothing here authorizes a source change.

**Status: Specified, with one inherited gap.** Authority: the owner's standing authorization to work the plan's next unblocked task. Specification only: no implementation, no deployment, no proof run, no browser round.

**The inherited gap, stated first because it changes how this document is read.** T138's only direct prerequisite is T020, which is code-complete on master but **not acceptance-complete**: its OPS-10 walk is open and belongs to the owner's hosted environment. The precedent is the one set for T041 and used again for T065: a walk that has not happened is not a reason to park a package, it is a reason to write down what the package stands on. So this audit is written against what the code does today, every claim is marked confirmed or missing, and §9 carries the items only that environment can close.

## 1. Objective and boundaries

**Business value.** A person who decides to try the product has three ways to fail before they ever book an appointment: the link in their mailbox expires and everything they typed is gone; their e-mail already has an account and the form tells them to sign in without saying what happens to the clinic they were setting up; or they finish signing up and cannot find their way back to the setup they abandoned. The product already provisions a trial clinic from a verified link in one transaction, and it already computes a setup checklist from the clinic's own data rather than storing progress - so the machinery to resume exists. What does not exist is a promise: nothing states what happens to an interrupted sign-up, and one path actively deletes it.

**Master trace.** Tasks T138, T139, T140, T141. Gaps: G73 (acquisition and onboarding, P1), G74 (module store, P1). Suites: LIFE-01, LIFE-02, LIFE-03. Requirements touched: FR-022, FR-034, FR-084, FR-085, FR-086. Decisions reviewed: OD-01 to OD-10, OD-31, OD-32, OD-37.

**Included.**

- T138: the acquisition-to-clinic path as it exists, and what "resumable onboarding with no duplicate clinic" requires on top of it (§3). This is the task this slice specifies.
- T139: deployment, clinic, specialty and starter-module configuration, reusing `provisionTenant` and the eligibility surface WP-12 built (§4).
- T140 and T141: the store, the quote and the two sales paths, consuming WP-07's fulfilment rather than minting rights in the UI (§5).
- The LIFE suites' definitions, each with the case that decides it (§7, `acceptance.md`).

**Excluded.** No prices and no commercial policy (WP-07 owns the catalog and the rights; this package shows and sells what that package defines). No entitlement decision in the UI: a quote reads the catalog, it does not grant. No change to the landing pages' content or to the marketing copy. No pilot, deployment or hosting work. No decision on what a trial includes beyond what `provisionTenant` does today.

**Release boundary.** WP-24 ships nothing to a clinic on its own. T138 and T139 change what happens before a clinic exists; T140 and T141 change what a customer can buy. The first clinic-visible effect is T139, and a commercial release additionally needs WP-07's fulfilment (T069) and WP-22's pilot evidence.

## 2. Existing implementation

Verified in this repository at `88198b99` by reading the source. Each row is something this package reuses rather than rewrites.

| Fact | Where |
|---|---|
| Sign-up is a public, rate-limited, proof-of-work-gated route set: options, submit, resend, verify | `server/src/modules/signup/signup.routes.ts` (four routes, all behind `requireSignupEnabled`) |
| A sign-up stores one pending row keyed by the normalized e-mail, with the clinic's name, the owner's name and phone, the specialty, the hashed password, the terms version, the language and the attribution | `signup.service.ts` `signup` → `repo.upsertPending` |
| The verification link is a hashed token with a 24-hour life, and the plaintext token exists only in the mail | `signup.service.ts` (`TOKEN_TTL_HOURS = 24`, `hashOf`), `sendLink` |
| A resend replaces the token for a pending sign-up and answers the same way whatever the e-mail, so it cannot be used to probe | `signup.service.ts` `resend`, `repo.replaceToken` |
| An e-mail that already has an account is answered `sign_in_instead` rather than an error | `signup.service.ts` `signup` → `authService.emailInUse` |
| Verifying provisions the clinic in one call: organization, first branch, owner, trial, primary specialty - and signs the owner in | `signup.service.ts` `verify` → `platform-tenant.service.ts` `provisionTenant`, then `authService.signInAfterPasswordSet` |
| A second click on a used link answers `already_verified` from a Redis key rather than provisioning twice | `signup.service.ts` `verify` (`VERIFIED_KEY`, `redis.set ... EX`) |
| An expired pending sign-up is deleted by the daily job | `signup.service.ts` `cleanupExpired` → `repo.deleteExpired`, called by the `trials-tick` job |
| The setup checklist is computed from the clinic's data on every read: items with `required`, `done`, `path`, `blocks`, `missing`, and steps of a module the clinic is not entitled to are left out | `onboarding.service.ts` `checklist`, `ITEMS` |
| The checklist records the two numbers LIFE-01 asks for: when the clinic signed up and how long it took to the first appointment | `onboarding.service.ts` (`signup_at`, `first_appointment_at`, `minutes_to_first_appointment`) |
| Hiding the card is only allowed once every required item is done, and a later addition brings it back | `onboarding.service.ts` `hide`, `addedSinceHidden` |
| Acquisition records exist: leads with a funnel, an anonymisation clock, an export and a match-by-e-mail/phone | `server/src/modules/lead/` (8 files; `lead.service.ts` `submit`, `match`, `exportCsv`) |

**What is missing, confirmed by reading:**

| Gap | Finding |
|---|---|
| G73 / LIFE-01: an expired sign-up is **deleted**, not resumable | `verify` refuses a token past `expires_at` with `errors.signup_token_invalid`, and `cleanupExpired` removes the pending row on the daily tick. Everything the person typed - clinic name, specialty, phone, password - goes with it, and the only way forward is to fill the form again |
| G73: `sign_in_instead` is a dead end | At sign-up the answer is returned without storing the intent, and at verify the pending row is **removed** before answering it. So a person who signed up, then created an account another way, loses the clinic details they entered and is told only to sign in |
| G73: nothing states the resume promise | There is no route, no document and no test that says what a person sees when they come back to an interrupted sign-up, which is why the two findings above are invisible until someone walks it |
| G73: the "no duplicate clinic" property is real but untested as a property | It holds today for three separate reasons - one pending row per e-mail, the `emailInUse` check at both ends, and the `already_verified` key - and no case states the property or covers a double submit, a double click and a race between two verifications |
| G73: onboarding has no way back from outside the app | The checklist resumes because it is computed, but a person who closed the tab has only the ordinary sign-in to return with; no mail, no bookmark and no stored "you were here" |

## 3. T138: acquisition to clinic, and what resumable means

**The path as it stands.** Landing → lead (optional) → `POST /public/signup` writes a pending row and mails a link → the link calls `POST /public/signup/verify` → `provisionTenant` creates the clinic, the branch, the owner, the trial and the primary specialty in one transaction → the owner is signed in → the checklist takes over and computes what is still missing.

**The promise this task makes.** An interrupted sign-up is resumed rather than restarted, and resuming never creates a second clinic.

Three rules make that true, and each is a change to the code above:

1. **A pending sign-up outlives its link.** The link expires; the sign-up does not. A person returning after the window sees "this link has expired" and a way to get a new one that keeps what they entered - which `resend` already does, so the change is that the pending row is no longer deleted at expiry and that the refusal offers the resume rather than ending the flow. What bounds the retention is a decision (§9): a pending sign-up holds a name, a phone, a specialty and a hashed password, and it is not a clinic yet.
2. **`sign_in_instead` carries the intent.** When the e-mail already has an account, the answer names the sign-in route *and* keeps the pending row, so a person who signs in and has no clinic can be offered the clinic they were setting up. The rule that makes this safe: the pending row is only ever consumed by the e-mail it was created for, and consuming it provisions through the same `provisionTenant` call.
3. **One clinic per e-mail, proved as a property.** The three reasons it holds today are accidental coverage; the case has to state it: two verifications of the same token, a verification racing a second sign-up for the same e-mail, and a double submit of the form all end with exactly one organization and one owner for that e-mail.

**What is deliberately not here.** No change to what a trial includes, no change to the terms-version rule, no new marketing surface, and no decision about whether an unverified sign-up should expire at all - that is §9's first question, and it is the owner's because it is a retention decision about personal data.

## 4. T139: the clinic's first configuration

`provisionTenant` already writes the starter configuration in one transaction (WP-12's audit records the list). T139 adds what the customer chooses before that call and what the plan allows after it:

- **Deployment**: clinic host or join an existing clinic (WP-06 owns the installer; this package only asks the question before provisioning).
- **Specialty and starter modules**: the specialty chosen at sign-up decides the modules, through the registry WP-07 mapped and WP-12's branch-level assignment. A module the plan does not carry is not offered, and the refusal names the condition (the same `withheldReason` surface WP-12 built for a second branch).
- **The safety rule**: the form cannot offer a configuration the server would refuse. Every option it shows is one `provisionTenant` and the entitlement resolver agree with, and a disagreement is a defect in the form rather than a message after submission.

## 5. T140 and T141: the store, and the two sales paths

The store shows what WP-07's catalog defines: owned, eligible, dependent, unavailable and upcoming modules, with prerequisites, version, one-time versus recurring totals, exclusions, renewal and tax before confirmation (master §9.9's second stage). Two paths reach the same fulfilment:

- **Unattended**: the customer buys, pays and receives the right without an operator.
- **Assisted**: a seller records the authorized seller, the customer's acceptance, the payment proof or the grant reason, with separation of duties and an audit entry.

Both call T069's idempotent fulfilment. **No right is ever minted in the UI**: a store that writes an entitlement is a second source of truth, and the case that catches it is a store that fails to write and a customer who still has the right.

## 6. Architecture and dependencies

**Upstream.** WP-01 and WP-02 (the deployment profiles and what a hosted installation is), WP-04 (installation identity, which the enrolment path hands to the installer), WP-06 (the installer's two modes), WP-07 (the catalog, the grants and the precedence), WP-12 (branch eligibility and the specialty assignment), WP-13 (the dashboard the checklist feeds).

**Downstream.** WP-21 (T046 and the isolation checks include the store's authority path), WP-25 (provisioning hand-off and closure, which is where an abandoned sign-up finally ends).

**The one shared decision.** Whether a pending sign-up is personal data with a retention clock is a decision that also touches WP-25's closure path; it is recorded once, in §9, and both packages read it from there.

## 7. Acceptance

Defined in `acceptance.md`. LIFE-01 is this slice's suite: a resumed setup that ends with exactly one clinic. LIFE-02 and LIFE-03 belong to T140 and T141.

## 8. Rollout and rollback

Nothing ships from this slice. T138's changes are additive at the route level and change one job's behaviour (the pending row is no longer deleted at expiry), so the rollback for the first is a revert of the route change and for the second is putting the deletion back - and both are named per task in `tasks.md`. T139's rollout is the form and the provisioning call, which is behind the sign-up flag that already exists (`SIGNUP_ENABLED`).

## 9. Assumptions, blockers and decisions

**Inherited blocker.** T020's OPS-10 walk is open and needs the owner's hosted environment. The sign-up and onboarding audit does not depend on it; T139's deployment question and T141's unattended purchase do.

**Assumptions, marked as such.**

- That the trial clinic `provisionTenant` creates is the shape a customer expects, since no document states what a trial includes.
- That the landing pages are the acquisition surface (WP-24's own prompt names them), and that the lead records exist to measure that funnel rather than to be a CRM.

**Decisions, answered.** Item 1 is the owner's answer of 26 December 2026; items 2 to 4 are decided here, because each has a known answer and none of them needed him.

1. **How long an unverified sign-up is kept, and what it holds - answered: 7 days past the link, then deleted.** The link lives 24 hours (`TOKEN_TTL_HOURS`); after it expires the row is kept a further **7 days** (`PENDING_RETENTION_DAYS`, the owner's answer of 26 December 2026 and no longer a placeholder) and the daily trials tick then removes it, so a person who returns late resumes from the same row instead of retyping. What is held in those seven days: the clinic's name in both languages, the owner's first and last name, phone, country, city, specialty, a bcrypt password hash, the terms version, language, attribution, the token hash and the provider flag. His reason: there is no reason to hold data for someone who never became a customer.
2. **A pending sign-up whose e-mail already has an account with no clinic - offer the clinic they were setting up.** The pending row stays consumable only by its own e-mail, which is what makes the offer safe: the person proving the address is the person the row belongs to. Refusing instead sends a customer who already exists to a dead end, and the case they are in (started a clinic, stopped, came back) is the common one.
3. **OD-32, when the host-or-join choice is made - at install time, not at sign-up.** At sign-up the person has no installation to attach to and the answer depends on hardware they have not chosen yet, so the form captures intent and the install decides. A sign-up that asked would be asking a question the person cannot answer yet.
4. **Whether the store is reachable from a local installation - no, not now.** Master §9.9 keeps the commercial portal available independently of a host, and a local installation has no store at all today (`localEntitlements`, no platform console). The screen must not offer a purchase it cannot complete, for the same reason OD-30 is "no, for now" in WP-13: a surface that cannot finish is worse than one that is absent.

**Open, not blocked.** Nothing here depends on any of the four; none of them blocks the audit or the task order.

## 10. Consistency check

**Against the master.** T138 to T141 keep their owners, prerequisites and gap links. G73's acceptance - "resumed setup with no duplicate clinic" - is §3's two rules plus the property in rule 3. No task is created or re-scoped, and no price or right is defined here.

**Against the register.** T138's row is what this document set fills; the package state moves from *partly present* (its modules are on master, its tasks are not) to *specified* for T138 only.

**Against neighbouring packages.** WP-07 owns the catalog, the grants and the precedence; §5 consumes them and mints nothing. WP-12 owns branch eligibility and the specialty assignment; §4 reuses both. WP-06 owns the installer's two modes; §4 asks the question and does not implement it. WP-25 owns closure, which is where an abandoned sign-up's retention clock ends.

**Against the code.** Every "confirmed" claim in §2 cites a path read at `88198b99`. Every "missing" claim says what was read to establish it: the expiry branch in `verify` together with the daily job, the `remove` before the `sign_in_instead` answer, and the absence of any route, document or case stating the resume promise.
