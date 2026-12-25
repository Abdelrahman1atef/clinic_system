# WP-15 | Inventory commercial separation and stock cutover

Draft downstream specification, 2026-12-22. Written against master `d6a2d109`. The [frozen master](../../master-plan-r3.md) §§13, 14, 26, 28, 29, 32, 39 and 40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-15-inventory-entitlement-and-cutover.md) govern this package. This file is the §39 template filled for WP-15. Nothing here authorizes a source change.

**Status: Proposed.** Specification only. **OD-20 and OD-21, which this package was waiting on, were answered by the owner on 2026-12-24**: stock posts into the clinic's one book and never into a second ledger, and an existing clinic arrives at cutover through one reconciled opening per branch rather than a replay of every historical movement. §5's contract and T122's opening builder are those answers, not proposals.

**Written order, as the coordinating side recorded it:** T098 the entitlement split, then T122 the legacy stock migration and accounting cutover, then T099 the item catalog. T099 is WP-16's task and appears here only as the consumer that makes the order visible; nothing in this package implements it.

## 1. Objective and boundaries

**Business value.** A clinic can already keep stock in this system, but only by buying full accounting: the stock services in `server/src/modules/accounting/costs.service.ts` require an activated accounting book, and the stock endpoints in `accounting.routes.ts` depend on accounting permission resources. Every clinic that wants to count materials therefore has to switch on bookkeeping it will never use. This package separates the two: a clinic can run operational inventory on its own, keep the accounting it already bought exactly as it bought it, and move between the two states later without its stock, its valuation or its history being reset.

**Master trace.** Tasks T098 (separate inventory capability from full accounting access) and T122 (qualify legacy stock migration and accounting cutover). T122's direct prerequisite is T098; T098's are T070 and T078. Gaps: G56 (inventory sold independently of accounting, P0) and G70 (legacy stock migration and accounting cutover, P0). Suites: COMM-04, INV-09, INV-12. Requirements: FR-057, FR-061. Owner decisions: OD-20 and OD-21, both answered by the owner on 2026-12-24 - stock posts into the clinic's one book, and one reconciled opening per branch at cutover.

**Included.** The capability boundary between inventory, procurement, equipment and full accounting; the four effective-access states and the twelve directed transitions between them; what a clinic keeps when a capability is withheld; the shared stock boundary that WP-16 to WP-19 consume; the legacy stock mapping, opening balances, closed-period reconciliation, idempotency and mid-failure rollback for a cutover.

**Excluded.** The item catalog, warehouses, lots, QC, FEFO and counts (WP-16, WP-17). Procurement and receiving (WP-18). Equipment (WP-19). Pricing, packaging or entitlement sales terms (WP-07, WP-08). The backup and restore mechanism a cutover runs on (WP-05). Migration rehearsal and pilot acceptance (WP-22). No new pricing, contract term or regulatory claim is introduced here.

**Release boundary.** This package ships no user-visible capability of its own. It produces the entitlement boundary and the cutover procedure that WP-16 to WP-19 build on, and it supplies evidence to WP-22. Its acceptance evidence is a prerequisite of the inventory release gate, not of the prototype.

## 2. Existing implementation

Verified in this repository at `d6a2d109`. This package extends a working stock ledger; it does not invent one.

- **Stock ledger and valuation.** `AccountingStockItem`, `AccountingStockBalance`, `AccountingStockReceipt`(+`Line`), `AccountingStockLayer`, `AccountingStockMovement`(+`Line`), `AccountingSupplier`, `AccountingSupplierBill`(+`Line`), `AccountingSupplierPayment`, `AccountingFixedAsset`, `AccountingSourceEvent`, `AccountingJournal`. FIFO, moving-average valuation, consumption, transfers, supplier returns, loss, write-down, source events, transaction locking, idempotency and audit recording are implemented.
- **The coupling that has to be cut.** `server/src/modules/accounting/costs.service.ts` requires an activated accounting book (`activeBook`); `accounting.routes.ts` guards stock endpoints with accounting permission resources. The master forbids removing the active-book guard globally (§13.3) — the boundary has to be introduced around it, not by deleting it.
- **Entitlement resolution.** `server/src/config/modules.ts` is the single source of truth: every permission resource belongs to exactly one module, and module kind decides what a withheld module does — `essential` (always on), `records` (existing records stay readable, every other action refused), `tool` (refused and hidden). `server/src/modules/entitlement/entitlement.service.ts` resolves modules and features from plan, overrides, specialty and flag, caches for 60 seconds, and already exposes `readOnlyModules` — the mechanism the "authorized history survives" requirement needs.
- **Accounting openings and periods.** `opening.repository.ts`, `opening.service.ts`, `period-close.service.ts`, `period-close.controller.ts`, `period-close.validator.ts`, `period-lock.ts`. A cutover has to reconcile against these, not around them.
- **Tests that already exist and must keep passing.** `server/tests/accounting/` (openings, month-close, posting, events, supplier-stock and the rest) and `server/tests/entitlements/` (resolve, routes, stamp, multibranch).

## 3. Effective access: the four states

Access is two bits: advanced inventory (I) and full accounting (A). Book activation, historical capture obligations and procurement rights are separate state and are not implied by either bit.

| I/A | New operations | Protected behavior that survives |
|---|---|---|
| 00 | Neither advanced module. Only the shared operations a separately owned product needs. | Authorized history, safety holds, pending obligations, exports and reconciliation. |
| 01 | Existing accounting, including the stock functions it has today. | All contracted functions grandfathered. No forced inventory purchase and no automatic warehouse features. |
| 10 | Scoped operational stock setup, receipts, movements, QC, valuation and counts. | No general-ledger UI, no payroll, no unrelated capture activation, no implicit posting permission. Durable financial provenance preserved. |
| 11 | Both, through one supplier, book, stock ledger and valuation path. | Exactly one eligible source event and one posting per business effect. No duplicate opening and no historical replay. |

Procurement alone is a separate right: it includes minimal shared receiving, traceability, QC and disposition without conferring either bit. Procurement expiry blocks new commitments while allowing required completion of existing orders. No liability arises from physical receipt alone, and bill-linked financial returns are maintained.

## 4. The twelve directed transitions

Each row is one direction. "Keeps" and "Loses" are what the clinic observes; "Server" and "Menu" are what the implementation must do in that direction. Every direction additionally requires: a preview of effects, a lock for the duration, a revision check, deduplicated retries, and a before/after comparison of quantities, layers, balances, journals, open periods, closed periods and pending receipts. An existing book is never reset by a licence change. An unsafe transition is rejected or held for review, with scoped completion and corrections for outstanding business. Legacy paths keep their safety restrictions.

| # | Direction | Keeps | Loses | Server | Menu |
|---|---|---|---|---|---|
| 1 | 00 → 01 | Nothing yet; starts with verified book, opening and balances | — | Verify book, opening and existing balances before enabling accounting; refuse if they do not reconcile | Show accounting entries only after the check passes |
| 2 | 01 → 00 | Authorized history, exports, reconciliation, pending obligations | New accounting actions | Restrict new accounting actions; preserve the book and its required jobs | Hide accounting entry points; keep history and exports reachable |
| 3 | 00 → 10 | — | — | Establish operational valuation and verified initial stock; no general ledger | Show inventory only; no accounting screens |
| 4 | 10 → 00 | Custody, holds and history | Optional movements | Freeze optional movements; retain custody and holds | Hide inventory entry points; keep history reachable |
| 5 | 00 → 11 | — | — | Reconcile one opening, activate once, assign locations; one source event per effect | Show both; no duplicate posting path |
| 6 | 11 → 00 | History, holds, obligations | Both sets of new actions | Apply both downgrade checks atomically | Hide both; keep history and exports |
| 7 | 01 → 11 | Original accounting stock paths | — | Map legacy balances to controlled allocations without reposting | Add inventory screens over the same stock |
| 8 | 11 → 01 | Accounting stock paths, lot and hold controls | Inventory-only operations | Keep original accounting stock paths subject to existing lot and hold controls | Hide inventory-only screens; keep accounting |
| 9 | 10 → 11 | Operational stock and valuation | — | Fence writes; reconcile layers, opening value and event cutoff; require independent approval before switching | Show accounting after approval only |
| 10 | 11 → 10 | Operational rights | Mandatory accounting capture for active books | Preserve mandatory capture for active books; expose only operational rights | Hide accounting; keep inventory |
| 11 | 01 → 10 | Stock continuity | — | Validate accounting exit and stock continuity together | Hide accounting; show inventory |
| 12 | 10 → 01 | — | Advanced inventory actions | Complete cutover and reconcile allocations before disabling advanced actions | Show accounting; hide inventory-only screens |

Expiry, refund and reactivation follow the same twelve directions and the same checks; they are not a thirteenth path.

## 5. Shared stock boundary (contract)

This package produces the boundary; WP-16 to WP-19 consume it and must not fork it. Recorded here in the shape wp-23 uses for a contract record.

| Field | Value |
|---|---|
| Producer | WP-15 (this package) |
| Consumers | WP-16 item catalog, WP-17 counts and consumption, WP-18 procurement and receiving, WP-19 equipment |
| Version | 1, additive changes only inside 079; an incompatible change needs a new version and a transition window |
| Input | Organization, branch, capability state (I/A), operation intent, idempotency key, actor and revision |
| Output | Stock effect (movement + lines), valuation effect (layer/balance), financial source event where the book is active, and the refused reason when not permitted |
| Ownership | One organization book; one supplier master; one stock ledger. Inventory never creates a second ledger or a second value |
| Permission and scope | Inventory operations require the inventory capability and inventory permission resources; accounting operations keep their existing resources. Neither confers the other |
| Validation | Quantity and monetary precision as today; no negative balance unless the existing rules allow it; lot and hold controls preserved on every legacy path |
| Errors | Capability not entitled, book not active where accounting capture is mandatory, revision stale, duplicate idempotency key with a different payload, period closed |
| Idempotency | One eligible source event and one posting per business effect; retries deduplicate by key |
| Compatibility | Current accounting-enabled customers keep working unchanged (state 01) |
| Migration needs | Legacy stock mapping and opening reconciliation per §4 and plan.md |
| Audit | Every transition and every stock write records actor, before/after and reason |
| Fixtures | Per-state fixtures for 00, 01, 10 and 11, plus one per transition direction |
