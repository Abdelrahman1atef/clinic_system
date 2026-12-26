# WP-07 | Local task register

Children of T065-T070, T129 and T130. Each has one accountable lead, its own order, tests and evidence requirement. Evidence IDs follow the register's `EV-` convention; none has a run record, and this file does not create one.

## WP-07-T065-01 · Map commercial products to existing entitlement capabilities

- **Master task:** T065 · **Suite:** COMM-03 · **Evidence:** `EV-T065-01-COMM-03`
- **Lead:** specification (this document set)
- **Order:** 1 · **Depends on:** T020 (code-complete; the OPS-10 walk is open, recorded as an inherited blocker rather than a prerequisite met)
- **Produces:** `spec.md`, `plan.md`, `tasks.md`, `acceptance.md`, `data-model.md`
- **Acceptance:** all twenty capabilities of master §9.3 are joined to a registry key or named as having none; every "confirmed" claim cites a path read at `ba2c0748`; every "missing" claim says how it was checked; the four capabilities with no key and the one key with no product are named; no decision is closed and no price is set
- **Rollback:** not applicable (documentation)
- **Status:** Specified. Not implemented, not verified, not accepted.

## WP-07-T066-01 · The approved module dependency graph

- **Master task:** T066 · **Suite:** COMM-03 · **Evidence:** `EV-T066-01-COMM-03`
- **Lead:** entitlement module
- **Order:** 2 · **Depends on:** T065-01
- **Affected paths:** `server/src/config/modules.ts`, `server/tests/architecture/modules.test.ts`, the resolver's eligibility stage in `server/src/modules/entitlement/entitlement.service.ts`
- **Work:** dependencies as data on each module definition, validated at startup (an unknown key, a self-reference and a cycle are all refused), a refusal at purchase and at grant time that names the missing prerequisite, and a read for the console that shows what a product needs before it is bought
- **Tests:** a cycle is refused; a missing dependency refuses the purchase; a parent disabled leaves the child's existing records readable and refuses new use; the graph matches master §9.3 row for row
- **Acceptance:** no capability can be granted without its prerequisites, and the refusal names the prerequisite rather than the product
- **Rollback:** remove the array and the refusals; every plan and override resolves as it does today

## WP-07-T129-01 · Entitlement precedence and conflict contract

- **Master task:** T129 · **Suite:** COMM-10 · **Evidence:** `EV-T129-01-COMM-10`
- **Lead:** entitlement module
- **Order:** 3 · **Depends on:** T066-01
- **Parallel with:** T130-01
- **Affected paths:** `server/src/modules/entitlement/entitlement.service.ts` (`compute`), `server/tests/entitlements/`, master §9.8
- **Work:** the eight stages of §9.8 as one ordered decision with a trace per key, plus the intentional customer disable kept separate from an administrative restriction, and OD-31's specialty question recorded as preserved-stricter rather than decided
- **Tests:** a table case per stage; a conflict case where two sources grant and withhold the same key; the continuity case where a security hold beats a paid right and the right survives it
- **Acceptance:** COMM-10's parity case passes: the same inputs produce the same answer through the API, the console's read and a report
- **Rollback:** the order is control flow today; a wrong order is a defect to fix, not a feature to revert

## WP-07-T130-01 · Versioned prices, currencies and agreement evidence

- **Master task:** T130 · **Suite:** COMM-11 · **Evidence:** `EV-T130-01-COMM-11`
- **Lead:** commercial records
- **Order:** 3 · **Depends on:** T066-01
- **Parallel with:** T129-01
- **Affected paths:** `server/prisma/schema.prisma` (offer revision), `server/src/modules/plan/`, `server/src/modules/platform-billing/`, `docs/api/openapi.json`
- **Work:** an immutable offer revision (product, price, currency, minor-unit scale, effective window, market, tax basis, rate version, rounding rule, term), the snapshot columns an order, invoice and credit line carry, and the requote-on-expiry rule
- **Tests:** a historical replay reproduces an old quote exactly; a credit is exact in its original currency; an expired offer cannot be confirmed without a fresh one; repricing a plan does not change an issued invoice
- **Acceptance:** every issued document can be reproduced from its own snapshot, and no currency conversion happens silently
- **Rollback:** drop the revision table; no existing row moves

## WP-07-T067-01 · Permanent grants and version eligibility

- **Master task:** T067 · **Suite:** COMM-01, COMM-02 · **Evidence:** `EV-T067-01-COMM-02`
- **Lead:** entitlement module
- **Order:** 4 · **Depends on:** T129-01, T130-01
- **Parallel with:** T068-01
- **Affected paths:** `server/prisma/schema.prisma`, a migration, `server/src/modules/entitlement/entitlement.repository.ts` (`findInputs`, `findStamp`), `server/src/shared/tenant-tables.ts`, `server/src/cli/rls-check.ts`
- **Work:** the grant record of `data-model.md` §2, the resolver's fifth input, the stamp entry, the classification, and version eligibility as its own field so a licence tied to a version is not confused with a licence tied to a machine
- **Tests:** a permanent grant survives its subscription's cancellation; a temporary override expiring does not remove it; writing a grant changes the stamp; a clinic's grant is invisible to another clinic; a local installation resolves exactly as it does today
- **Acceptance:** COMM-01 and COMM-02 pass: a clinic buys once, keeps the right after the subscription ends, and loses nothing else
- **Rollback:** drop the table and remove the input; every clinic resolves from its plan again

## WP-07-T068-01 · Recurring software and independent service subscriptions

- **Master task:** T068 · **Suite:** COMM-01, COMM-02 · **Evidence:** `EV-T068-01-COMM-02`
- **Lead:** subscription module
- **Order:** 4 · **Depends on:** T129-01, T130-01
- **Parallel with:** T067-01
- **Affected paths:** `server/src/modules/subscription/`, `server/prisma/schema.prisma`
- **Work:** a subscription that grants capabilities rather than a plan, and an independent service subscription (backup quota, hosting) whose lapse does not touch clinical access, on the existing state machine rather than a second one
- **Tests:** a service subscription lapsing leaves clinical access and the clinic's status alone; a recurring software grant lapses into grace and returns without rebuilding records; the existing plan subscription's transitions are unchanged
- **Acceptance:** COMM-02 passes for both terms, and no existing clinic's state machine moves
- **Rollback:** the new subscription kinds are rows with a kind; removing the kind leaves the existing rows valid

## WP-07-T069-01 · Idempotent commercial fulfilment

- **Master task:** T069 · **Suite:** COMM-06, COMM-11 · **Evidence:** `EV-T069-01-COMM-11`
- **Lead:** fulfilment
- **Order:** 5 · **Depends on:** T067-01, T068-01
- **Affected paths:** `server/src/modules/billing-webhook/`, a fulfilment module, `server/prisma/schema.prisma`
- **Work:** one order line fulfilled once, a fulfilment attempt record with its own outcome, the grant written in the same transaction as the attempt, and a retry that resumes a partial failure instead of repeating a payment
- **Tests:** a duplicate webhook fulfils once; a partial failure retried completes without a second charge; a refund reverses exactly the line it names; an out-of-order callback does not revoke a grant
- **Acceptance:** COMM-06 and COMM-11 pass: no duplicate grant from a redelivered callback, and every credit exact in its own currency
- **Rollback:** the attempt record is additive; deleting it leaves the grants it wrote, which is the safe direction

## WP-07-T070-01 · Grandfathering, refunds, cancellation and reactivation

- **Master task:** T070 · **Suite:** COMM-05, COMM-10 · **Evidence:** `EV-T070-01-COMM-10`
- **Lead:** verification
- **Order:** 6 · **Depends on:** T069-01
- **Affected paths:** `server/tests/commercial/` (new), the comparison tooling the register's WP-02 row already contemplates
- **Work:** the legacy evaluation frozen as its own case, the per-customer comparison, and the four behaviours as suites: grandfathering, refund, cancellation and reactivation
- **Tests:** an existing customer's effective capabilities are unchanged by the new catalog; a refund revokes only the line it names; a cancellation keeps records readable and reactivation restores access without rebuilding anything; a reactivated clinic's permanent rights were never touched
- **Acceptance:** COMM-05 and COMM-10 pass, and the comparison reports zero unintended differences on the seeded plans
- **Rollback:** not applicable (verification); a failure is a defect report

## Ordering and parallelism, in one line

`T065-01 → T066-01 → (T129-01 ∥ T130-01) → (T067-01 ∥ T068-01) → T069-01 → T070-01`. Nothing after T065-01 starts before it is reviewed; T067-01 and T068-01 each need both of T129-01 and T130-01, because a grant with no precedence rule and no price revision is a row nothing can resolve or bill.
