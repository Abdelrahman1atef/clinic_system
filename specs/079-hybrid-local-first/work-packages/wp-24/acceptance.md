# WP-24 | Acceptance and release gates

The suites this package owes, each with the case that decides it. None has a run record. A suite is not satisfied by a passing test that does not contain its case.

## 1. LIFE-01 · A resumed setup, and exactly one clinic

The package's own suite, and the one this slice specifies.

- A sign-up interrupted past the link's window is resumed from the same pending row: the clinic name, the specialty and the phone the person entered are still there, and the new link completes the same sign-up.
- A sign-up whose e-mail already has an account is offered the clinic after sign-in, or explicitly not - and the account ends with no half-provisioned clinic either way.
- The property, asserted as counts rather than statuses: two verifications of one token, a verification racing a second sign-up for the same e-mail, and a double submit of the form each end with **one** organization and **one** owner for that e-mail.
- The two numbers the checklist already records are the evidence the suite reports: `signup_at` and `minutes_to_first_appointment`.

**Evidence:** `EV-T138-01-LIFE-01`, `EV-T138-02-LIFE-01`, `EV-T138-03-LIFE-01`, `EV-T139-01-LIFE-01`.

## 2. LIFE-02 · The store shows what the catalog defines

- Owned, eligible, dependent, unavailable and upcoming modules, with prerequisites, version, one-time versus recurring totals, exclusions, renewal and tax before confirmation.
- A module whose prerequisite is missing shows the prerequisite, not a buy button.
- An expired offer cannot be confirmed without a fresh quote.
- A duplicate purchase across two devices is refused.
- Nothing the store shows contradicts what the entitlement resolver would grant.

**Evidence:** `EV-T140-01-LIFE-02`.

## 3. LIFE-03 · Two sales paths, one fulfilment

- An unattended purchase and an assisted sale both reach T069's fulfilment, and both produce exactly one grant.
- A store that fails to write leaves no right behind it.
- An assisted sale without the support session and the recorded acceptance is refused.
- A refund reverses exactly the line it names, and no other.
- A duplicate callback grants once.

**Evidence:** `EV-T141-01-LIFE-03`.

## 4. Regression coverage this package must not break

- `server/tests/signup/`: the existing sign-up, resend and verify cases, including the terms-version refusal and the specialty refusal.
- The provisioning suites: `organization-creation.test.ts`'s pinned call-site count moves with any new `prisma.organization.create`, and the comment names the file.
- `server/tests/onboarding/`: the checklist's required items, the hide rule and the card returning when something is added.
- `server/tests/entitlements/`: the resolution table, so a store read cannot change what the resolver answers.
- The audit registry: any new mutating route resolves to an entry or is listed with its reason.

## 5. Performance budgets

- The sign-up form's option list is a read: it must not add a query per option. Master §21.1's budgets apply to the request path.
- The store's quote preview is a read over the catalog and the resolver; a preview that provisions anything is a defect rather than a slow path.

## 6. Security, privacy and data ownership

- A pending sign-up is personal data: a name, a phone, a hashed password and an e-mail, for someone who is not yet a customer. Its retention is a decision with a clock (§9 decision 1), not an unbounded row.
- The pending row is consumable only by its own e-mail, and consumption goes through the one provisioning path.
- No right is minted outside fulfilment, and the store has no write path to entitlements.
- The assisted sales path records the seller, the acceptance and the proof, with separation of duties and an audit entry.
- No clinical payload crosses to the commercial portal (master §9.9).

## 7. Release gates

- T138's changes ship behind `SIGNUP_ENABLED`, so the whole path can be turned off without a revert.
- T139 ships with the same flag.
- T140 and T141 ship only with WP-07's T069 fulfilment, and a commercial release additionally needs WP-22's pilot evidence.

## 8. Blocked, and named as blocked

| Item | What it needs | Who can close it |
|---|---|---|
| T139's deployment question | The owner's answer on where the clinic-host/join choice is made (OD-32) | The owner |
| T141's unattended purchase on a hosted installation | T020's OPS-10 walk | The owner's hosted environment |
| The retention clock for a pending sign-up | How long an unverified sign-up is kept, and what it holds | The owner |
| The `sign_in_instead` outcome | Whether an existing account with no clinic is offered the pending one | The owner |
