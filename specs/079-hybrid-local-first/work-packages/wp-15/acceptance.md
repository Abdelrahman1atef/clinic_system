# WP-15 | Acceptance

Every check below can fail. A check that passes when the transition is removed, or that measures a count rather than a property, is replaced. Each row names the evidence ID it must produce; the evidence ID is what [tasks.md](tasks.md) children cite and what WP-22 rehearses.

## COMM-04 — the capability boundary

| Case | What must be shown | Evidence |
|---|---|---|
| COMM-04-a inventory without accounting | A clinic in state 10 performs a receipt, a movement, a valuation and a count; no journal, no payroll and no general-ledger entry exists afterwards | COMM-04-E1 |
| COMM-04-b accounting untouched | A clinic in state 01 behaves exactly as it does today: every existing accounting route and test unchanged, `activeBook` guard still refusing where it refuses now | COMM-04-E2 |
| COMM-04-c history survives withholding | With the inventory capability withheld from a clinic that has stock records, the records stay readable, exports and reconciliation still work, and every new inventory action is refused with the reason | COMM-04-E3 |
| COMM-04-d procurement alone | A clinic holding procurement without either bit can receive, trace and put away, and cannot open either module; when procurement expires, new commitments are blocked while existing orders complete | COMM-04-E4 |
| COMM-04-e one access system | No second permission or entitlement mechanism exists: every new resource is catalogued in the module registry, and the architecture test that fails on an uncatalogued resource passes | COMM-04-E5 |
| COMM-04-f two-organisation isolation | For every clinic route this package touches, a second organisation's session is refused, on the server and not only in the menu | COMM-04-E6 |
| COMM-04-g withheld state visible | In the clinic app, a withheld capability hides its menu, tab and route, and the withheld reason is the same one the server reports | COMM-04-E7 |

## INV-09 — legacy stock migration and cutover

| Case | What must be shown | Evidence |
|---|---|---|
| INV-09-a mapping is by identity | Every existing stock row maps by id to exactly one target row; a row that cannot be mapped exactly is refused and listed, never coerced | INV-09-E1 |
| INV-09-b one opening, reconciled | One opening per organization and branch, valued from the layers that produced it, equal at the existing monetary precision; a branch with no mapped stock gets no opening | INV-09-E2 |
| INV-09-c closed periods are not reopened | A movement inside a closed period is recorded as historical with its original date; the period's closing balance reconciles to the mapped balance; a difference blocks the cutover and is reported per period | INV-09-E3 |
| INV-09-d idempotent run | Re-running with the same key is a no-op that reports the first run; the same key with a different payload is refused; a partial run resumes from recorded source ids with no duplicate row | INV-09-E4 |
| INV-09-e no half-applied clinic | A failure mid-run leaves either every mapped row, opening and event, or none; the clinic is never left with stock in two ledgers | INV-09-E5 |
| INV-09-f rollback drill | From a recovery point taken immediately before the run, restore and re-run from the mapping table reproduces the same comparison | INV-09-E6 |
| INV-09-g evidence written | The mapping table, before/after comparison, idempotency key and commit time exist as evidence for the run and are re-derivable | INV-09-E7 |

## INV-12 — the twelve directed transitions

| Case | What must be shown | Evidence |
|---|---|---|
| INV-12-a every direction | All twelve directions in spec §4 can be performed, each with a preview of effects, a lock for its duration and a revision check | INV-12-E1 |
| INV-12-b no duplicate effect | Across 00 → 11 and 11 → 00 there is exactly one eligible source event and one posting per business effect; no duplicate opening and no historical replay | INV-12-E2 |
| INV-12-c the book is never reset | A licence change never resets or replays an existing book: before/after quantities, layers, balances, journals, open periods, closed periods and pending receipts are compared, and any difference blocks the transition | INV-12-E3 |
| INV-12-d unsafe transition refused | A transition that would leave an active book without its mandatory capture, or a clinic without custody of its stock, is refused or held for review with a scoped completion path | INV-12-E4 |
| INV-12-e retries deduplicate | A transition retried with the same key is a no-op; the same key with a different payload is refused | INV-12-E5 |
| INV-12-f expiry, refund and reactivation | These follow the same twelve directions and the same checks; none of them is a thirteenth path | INV-12-E6 |
| INV-12-g legacy paths keep their restrictions | After any transition, legacy stock paths keep their lot and hold controls and their safety restrictions | INV-12-E7 |

## What is not claimed

No pricing, contract term, retention period or regulatory claim is verified here. The financial treatment of historical stock at full-accounting activation was left to an accounting review and an owner decision (master §13.2), and **the owner answered it on 2026-12-24**: stock posts into the clinic's one book and never into a second ledger, and an existing clinic arrives at cutover through one reconciled opening per branch rather than a replay of every historical movement (OD-20 and OD-21, recorded in the [progress register](../../progress-register.md) and in [spec.md](spec.md)). INV-09-b and INV-12-b are therefore not blocked on a decision; what they still need is the `EV-` run record every case in this package needs, and §40 does not let code stand in for it.
