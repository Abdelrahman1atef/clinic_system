# WP-15 | Plan

Order, dependencies, cutover design, risk and rollback for T098 then T122. Estimates are engineering days and belong to the child tasks in [tasks.md](tasks.md); this file says why they run in this order.

**Status: Proposed.** Specification and planning only. Nothing here authorizes a source change.

## 1. Order

**T098 first, always.** T122 moves a clinic's stock and value into a ledger whose entitlement boundary does not yet exist; doing it first would mean writing the cutover twice, once against accounting-only access and again against the boundary. T098 also decides what "inventory without accounting" means operationally, which is what a cutover targets.

**T122 second.** It depends on T098 by the master's own table. It is the only task in the package that touches live clinic data, so it goes after the boundary is stable and after WP-05's backup path is proven: a cutover that cannot be restored is not a cutover.

**T099 is not ours.** The item catalog belongs to WP-16 and is listed in the master as depending on T122. We record the order (T098 → T122 → T099) so nobody plans a catalog slice first, and we hand WP-16 the boundary in §5 of the spec.

## 2. Dependencies

| Dependency | Why it is a dependency | State |
|---|---|---|
| WP-05 backup and restore (T036, T039) | A cutover must be restorable from a recovery point taken immediately before it | Specified, not implemented |
| Feature 078 accounting (openings, periods, stock ledger) | The cutover reconciles into these; it does not replace them | Implemented and tested |
| Entitlement resolution (`config/modules.ts`, `entitlement.service.ts`) | The boundary is expressed as modules and permission resources | Implemented; inventory keys do not exist yet |
| WP-22 migration rehearsal | The cutover procedure is rehearsed there before any clinic runs it | Deferred with the rest of 079 |
| Owner accounting approval | The financial treatment of historical stock at full-accounting activation is explicitly left to accounting review and owner approval (master §13.2) | **Answered 2026-12-24** (OD-20, OD-21): one book and one set of numbers, and one reconciled opening per branch at cutover rather than a replay of every movement |

## 3. Cutover design (T122)

**3.1 Legacy stock mapping.** Every existing stock-bearing row in `AccountingStockItem`, `AccountingStockBalance`, `AccountingStockReceipt`(+`Line`), `AccountingStockLayer`, `AccountingStockMovement`(+`Line`) is mapped by identity, not by name: item id, branch id, unit, quantity, unit cost, layer order and date. A row that cannot be mapped exactly is refused and listed, never coerced. The mapping table is written to disk as evidence before the migration runs, so the reconciliation can be re-derived later.

**3.2 Opening balances.** One opening per organization and branch, dated at the cutover instant, built from the mapped balances. Opening value equals the sum of the layers that produced it, to the existing monetary precision. No opening is posted twice, and no opening is posted for a branch with no mapped stock. Where the book is active, the opening is a financial event like any other; where it is not, the opening is operational only and carries no journal.

**3.3 Closed-period reconciliation.** If a mapped movement falls inside a closed accounting period, the cutover does not reopen it. It records the movement as historical with its original date, reconciles the closing balance of the period against the mapped balance, and reports a difference as a blocker rather than an adjustment. Period locks are respected: `period-lock.ts` is consulted, not bypassed.

**3.4 Idempotency.** The cutover runs under one idempotency key per organization, branch and cutover instant. Re-running it with the same key is a no-op that reports what it did the first time; re-running with a different payload under the same key is refused. Each mapped row carries its source id so a partially applied run can be resumed without duplicating anything.

**3.5 Mid-failure rollback.** The cutover is one transaction per organization: either every mapped row, opening and event lands, or none does. If the run fails after committing (for example while writing evidence), the recovery path is the WP-05 recovery point taken immediately before, plus the mapping table, which is sufficient to reproduce the run exactly. A clinic is never left with half its stock in the new ledger and half in the old one; if the transaction cannot be completed, the capability transition is refused rather than half-applied.

**3.6 Evidence.** The run writes: the mapping table, the before/after comparison of quantities, layers, balances, journals, open and closed periods and pending receipts, the idempotency key and the commit time. That is what WP-22 rehearses and what acceptance INV-09 checks.

## 4. Risk

| Risk | Effect | Mitigation |
|---|---|---|
| Removing the active-book guard globally to make inventory work | Accounting integrity lost for every existing clinic | The guard stays; the boundary is introduced around it (spec §2, §5) |
| A licence change resetting or replaying a book | Duplicate value, broken audit | An existing book is never reset by a licence change; transitions compare before and after (spec §4) |
| Cutover applied to a clinic with a closed period containing stock | Silent historical restatement | Closed periods are reconciled, never reopened; a difference blocks the cutover (plan §3.3) |
| A half-applied cutover | Two ledgers, or a clinic that cannot trade | One transaction per organization, refusal over partial application, recovery point as the rollback (plan §3.5) |
| Entitlement expressed as a new permission system | Two sources of truth for access | The boundary uses the existing module registry and permission resources only (spec §5) |
| WP-16 building its own stock writes | Two ledgers in practice | The shared boundary is a contract with WP-16 to WP-19 as named consumers (spec §5) |

## 5. Rollback

- **Entitlement transition:** reversing a transition is the opposite direction in spec §4, with its own checks; nothing is deleted, so a reversal restores the previous state rather than reconstructing it.
- **Cutover:** restore the WP-05 recovery point taken immediately before the run, then apply the recorded mapping table if the clinic chooses to retry. The mapping table is what makes a retry identical rather than approximate.
- **Partial feature:** because the package ships no user-visible capability, a rollback is a capability state change, not a data loss event.

## 6. Out of scope for this plan

Item catalog, warehouses, lots, QC, FEFO, counts, consumption, procurement, receiving, equipment, pricing, packaging and the pilot rehearsal. Each is named in the spec's Excluded section with the package that owns it.
