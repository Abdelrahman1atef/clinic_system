# WP-15 work sequence

One accountable lead per child, assigned before Ready. Estimates are engineering days. Read [plan.md](plan.md) for order and cutover design, and [acceptance.md](acceptance.md) for the checks each child must produce evidence for.

T098 comes before T122 in every case; T099 (WP-16) comes after both and is not in this package.

## T098 — separate inventory capability from full accounting access

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Days | Required artifact |
|---|---|---|---|---|---|---:|---|
| WP-15-T098-01 | T098 | Feature 078 entitlement module; master §13.2, §13.3 | Inventory, procurement and equipment exist as capabilities with their own permission resources, without a second access system | G56 FR-057 | COMM-04 | 3 | Module registry entries in `server/src/config/modules.ts` (kind, specialty, resources, locale keys), permission resources, en/ar locale keys, and the architecture test that fails on a catalogued resource with no module |
| WP-15-T098-02 | T098 | T098-01 | Stock operations work for an inventory-only clinic while the active-book guard still protects every accounting path | G56 FR-057/FR-061 | COMM-04, INV-12 | 5 | The operational stock path for state 10: scoped setup, receipts, movements, valuation and counts with no ledger, payroll or unrelated capture; `activeBook` guard intact for accounting routes; route-level entitlement check per module |
| WP-15-T098-03 | T098 | T098-01 | A clinic sees only what it is entitled to, and existing records stay readable when a capability is withheld | G56 FR-057 | COMM-04 | 3 | Clinic menu, tab and route gating for the inventory capability, plus the read-only treatment for record-holding modules; en/ar strings for the withheld state |
| WP-15-T098-04 | T098 | T098-02, T098-03 | All twelve directed transitions can be performed with preview, lock, revision check, deduplication and a before/after comparison | G56 FR-057 | INV-12 | 6 | Transition service implementing spec §4: preview, lock, revision check, idempotent retry, before/after comparison of quantities, layers, balances, journals, open and closed periods and pending receipts; refusal path for unsafe transitions |
| WP-15-T098-05 | T098 | T098-04 | The boundary is proven, not asserted | G56 FR-057 | COMM-04, INV-12 | 4 | Two-organisation isolation tests for every touched clinic route (constitution 1.3.0), entitlement tests on the server and in the clinic app (1.4.0), and one fixture per access state 00, 01, 10, 11 |

## T122 — qualify legacy stock migration and accounting cutover

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Days | Required artifact |
|---|---|---|---|---|---|---:|---|
| WP-15-T122-01 | T122 | T098-04; WP-05 T036-01 manifest | Every existing stock row maps by identity, and anything unmappable is refused and listed | G70 FR-061 | INV-09 | 4 | Mapping-table generator over items, balances, receipts, layers and movements; refusal list; mapping written as evidence before the run |
| WP-15-T122-02 | T122 | T122-01 | One opening per organization and branch, valued from the layers that produced it, with no second posting | G70 FR-061 | INV-09 | 5 | Opening builder: operational opening where no book is active, financial opening where one is, reconciled to the mapped layers at existing precision |
| WP-15-T122-03 | T122 | T122-01, Feature 078 period close and lock | Movements inside a closed period are recorded as historical and reconciled, never reopened | G70 FR-061 | INV-09 | 4 | Closed-period reconciliation against `period-close.service.ts` and `period-lock.ts`; a difference is a blocker, not an adjustment; report per period |
| WP-15-T122-04 | T122 | T122-02, T122-03 | The cutover runs once per organization, resumes after a partial run without duplicating, and refuses rather than half-applies | G70 FR-061 | INV-09, INV-12 | 6 | Transactional, idempotent cutover runner keyed per organization, branch and instant; resume from recorded source ids; before/after comparison written as evidence |
| WP-15-T122-05 | T122 | T122-04, WP-05 T039-01 | A failed cutover is recoverable, and the drill proves it | G70 FR-061 | INV-09 | 3 | Rollback drill: recovery point taken immediately before, restore, re-run from the mapping table, comparison identical; recorded result |

Forty-three engineering days: twenty-one for T098, twenty-two for T122.

**Order.** T098-01 first, because the module registry is the single source of truth every later child reads. T098-02 and T098-03 run together once it lands. T098-04 follows both, since a transition preview has to know what the menu and the routes will do. T098-05 closes T098. T122-01 opens T122 and depends on the manifest from WP-05. T122-02 and T122-03 run together. T122-04 needs both. T122-05 last, and it is the only child that may not start before WP-05's restore path exists.

**Parallelism.** T098-02 and T098-03 touch different files and can run at the same time; T098-04 must not be written by two leads, because preview, lock and comparison are one behaviour. T122-02 and T122-03 both read the mapping table but write different records and can run in parallel; T122-04 is single-lead. No child in T122 may be written before T098-04 lands, and none may touch `period-lock.ts` or `period-close.service.ts` without the accounting lead's review.

**What is deliberately not here.** T099 and everything in WP-16 to WP-19. They consume the boundary this package produces (spec §5) and are planned in their own packages.
