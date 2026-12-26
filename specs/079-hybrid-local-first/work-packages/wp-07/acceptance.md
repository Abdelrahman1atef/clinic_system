# WP-07 | Acceptance and release gates

The suites this package owes, each with the case that decides it and the evidence record it will name. None has a run record. A suite is not satisfied by a passing test that does not contain its case.

## 1. COMM-03 · The catalog is complete and every capability is accounted for

The package's own suite, and the one this slice delivers.

- Every capability master §9.3 lists is joined to a registry key at `server/src/config/modules.ts`, or named as having none, in `spec.md` §3.2. Twenty capabilities, twenty rows.
- Every row's "what carries it now" is a resolver input that exists: the plan's `module_keys`, an override, a specialty, a flag, or a limit. A row claiming a source the resolver does not read fails the suite.
- Every capability without a key names what giving it one would take, and the architecture test that would go red: `server/tests/architecture/modules.test.ts` fails on a key the plan, flag and specialty seeds do not know.
- Every registry key is either mapped to a capability or named as one the catalog has no product for. Today that is `clinical.exchange`.
- No price, and no binding policy, appears anywhere in the mapping.

**Evidence:** `EV-T065-01-COMM-03`. The run is a reading of the tree, so the record names the commit and the paths, not a test output.

## 2. COMM-01 · A right bought once is kept

- A clinic buys a capability through the product's own endpoints, and the capability is entitled on the next request.
- The subscription that sold it is cancelled. The capability is still entitled, and the clinic's other capabilities are unchanged.
- A temporary override for the same key expires. The permanent grant is untouched, which is the sentence master §9.5 makes non-negotiable: a temporary grant expiring must never remove independently held permanent rights.
- The clinic's data is readable throughout, and disabling a capability leaves its records readable while refusing every other action (the `records` kind's rule).
- **Evidence:** `EV-T067-01-COMM-02`.

## 3. COMM-02 · A recurring grant lapses and returns without losing anything

- A recurring software grant enters grace, expires, and is reactivated. Access returns at reactivation with no record rebuilt.
- An independent service subscription (backup, hosting) lapses. Clinical access and the clinic's status are unchanged, because a service is not a clinical capability.
- The plan subscription's existing transitions are unchanged by the new kinds: active to past_due to unpaid to canceled still drives the clinic's status the way `subscription.state.ts` does today, and an operator suspension is still never moved by a payment.
- **Evidence:** `EV-T067-01-COMM-02` and `EV-T068-01-COMM-02`.

## 4. COMM-06 · A redelivered callback does not grant twice

- The same provider event delivered twice fulfils the order line once.
- A fulfilment that failed halfway is retried and completes without a second charge.
- A refund reverses exactly the line it names, and no other line moves.
- A callback that arrives out of order does not revoke a grant that a later event already confirmed.
- **Evidence:** `EV-T069-01-COMM-11`.

## 5. COMM-11 · Every document can be reproduced, and every credit is exact

- A quote issued last year is reproduced from its own snapshot: product, price, currency, scale, tax basis, rate version, rounding rule and term.
- A credit is exact in the currency it was paid in, and no conversion happens silently.
- An expired offer cannot be confirmed without a fresh quote and fresh consent.
- Repricing a plan does not change an issued invoice, and a historical replay of an order matches to the minor unit.
- **Evidence:** `EV-T130-01-COMM-11` and `EV-T069-01-COMM-11`.

## 6. COMM-10 · One answer, and the conflict table holds

- The same inputs produce the same answer through the API, through the console's read and through a report. This is the parity case, and it is the reason the resolver is one function.
- Each of master §9.8's eight stages has a case, including: a security hold beats a paid right and the right survives it; an essential capability is never withheld; a customer's intentional disable does not erase a purchased right; a removed specialty leaves an owned right inactive rather than deleted.
- A conflict case walks two sources that grant and withhold the same key and asserts the documented order decides it.
- OD-31 is preserved, not decided: the running specialty condition stays, and the case records that the master's P32 wording differs.
- **Evidence:** `EV-T129-01-COMM-10` and `EV-T070-01-COMM-10`.

## 7. COMM-05 · An existing customer is not changed by the catalog

- The legacy evaluation is frozen as its own case and reproduces today's effective capabilities for the seeded plans.
- The per-customer comparison reports zero unintended differences on the seeded plans, and any difference it does report names the source that caused it.
- Grandfathering, refund, cancellation and reactivation each have a case, and reactivation restores access without rebuilding a record.
- **Evidence:** `EV-T070-01-COMM-10`.

## 8. Regression coverage this package must not break

- `server/tests/entitlements/` in full: the resolution table, the stamp's injectivity, the routes and the multibranch case.
- `server/tests/architecture/modules.test.ts`: a catalogued resource belongs to exactly one module, and a module key is known to the plan, flag and specialty seeds.
- `server/tests/architecture/tenant-tables.test.ts`: a new organisation table is classified KEEP or DELETE, plus NOT_EXPORTED when it is not clinic data.
- The subscription suites: every existing transition, the retry ladder and the operator paths.
- `server/tests/billing-webhook/`: the duplicate delivery, the stale received event and the reclaim path.
- The local profile: `localEntitlements` resolves from the specialty alone, and a populated grant table changes nothing for a local installation.

## 9. Performance budgets

- A resolution is one cached read: a cache hit costs no query, and a miss is the four index lookups the resolver makes today plus the grant read. Master §21.1's budgets apply to the request path, and the resolver is on it, so a grant read that is not index-backed is a defect rather than a tuning item.
- Writing a grant must invalidate the resolution for that clinic only. The stamp is per clinic; a global version bump for one clinic's purchase is a cache stampede and fails this suite.
- The fulfilment path is a webhook handler: it must answer inside the provider's timeout, so the grant write happens in the same transaction as the attempt record rather than in a queue hop.

## 10. Security, privacy and data ownership

- A grant is commercial data about a clinic: it carries `organization_id`, the tenant policy applies, and it is KEEP for the clinic's own export.
- No grant record names a patient, a clinical record or a person's health information. A grant names a capability, a scope, a term and an audit reference.
- Every administrative grant and revocation is audited with the actor, the reason and the revision, which is what master §9.4 and §9.7 require.
- The console surface stays behind the platform permissions that exist today, and a clinic's own surface stays behind `subscription:read` and `subscription:manage`.
- No clinical payload and no credential crosses to the commercial portal, per §9.9.

## 11. Release gates

- The package ships no clinic-visible capability before T067 and T069 are both merged: a grant with no fulfilment is a right nobody can buy, and a fulfilment with no grant is a payment that grants nothing.
- A commercial release additionally needs COMM-04, which is not this package's, and the pilot evidence WP-22 owns.
- T070's per-customer comparison runs before any migration of a real clinic's rights, and a reported difference stops the migration rather than being reviewed afterwards.

## 12. Blocked, and named as blocked

| Item | What it needs | Who can close it |
|---|---|---|
| T069's hosted fulfilment case | A hosted installation exercised against this build, which is T020's OPS-10 walk | The owner's hosted environment |
| T070's customer comparison on a real customer | A real customer's agreement to compare against | The owner, and a customer who is willing |
| T067's shape | The owner's answer on what a permanent right is (`spec.md` §10, decision 1) | The owner |
| OD-31 | Whether the specialty condition stays | The owner |
| OD-04 | Whether accounting is an add-on or an omission from every plan | The owner |
| The refund and grace policy | What a refund does to a permanent right, and what grace a lapsed grant gets | The owner |
