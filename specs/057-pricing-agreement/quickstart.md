# Quickstart — one walk for 054 + 056 + 057 (owner review 2026-10-31)

The three features are stacked (054 follow-up records ← 056 treatment sessions ← 057 pricing agreement), so they are walked together. Clinic billing (H4):
walk it before the merge. Set-up: a clinic with VAT 15 %, *Exempt citizens* on, a doctor with a new-consultation fee of 200 and a follow-up fee of 0, the follow-up
window 14 days and **1 free follow-up**; two patients — one citizen (the clinic's country), one foreigner.

| # | Owner's check | Walk |
|---|---|---|
| 1 | Entitlement created and used | Patient A checks in for a new consultation and pays 200 → *Follow-up policy* chip says New consultation; in the database there is one `follow_up_entitlements` row (window 14, allowed 1, fee snapshot 200, ends in 14 days). Book A again 3 days later and check in → *Follow-up 1/1* chip, no fee, one `follow_up_redemptions` row (slot 1). |
| 2 | The last follow-up cannot be used twice | Check A in again inside the window → New consultation (allowance used; the first entitlement is marked closed). Two receptionists pressing *Check in* for the last free follow-up at once → one follow-up, one new consultation. |
| 3 | Old session numbers stay after the estimate changes | Accept a plan for A with *Expected sessions* 3; hold sessions 1 and 2 → *Session 1 of 3 planned*, *Session 2 of 3 planned*. Raise the estimate to 5 (reason), lower it to 1, clear it → earlier sessions keep numbers 1 and 2 (the label reads *Session 2* when there is no estimate). |
| 4 | Pending classification | A has an open plan; the receptionist checks A in without choosing the plan → *Pending classification* chip, no consultation fee asked, no invoice. The doctor opens the visit: *Complete* is refused; choose *Session of TP-…* (no fee, linked) — or on another visit *New consultation or follow-up* (the follow-up rules decide; a fee goes on the visit bill). |
| 5 | Per session vs fixed | Accept one plan without a pricing choice (per session — bills item by item as always) and another as *Fixed price* 3,000 by phase (1,000 / 2,000). |
| 6 | Phase billing | Fixed plan → *Agreement* card → *Bill 1. …*: a cash draft with one *Plan agreement* line of 1,000 (before VAT); pressing it again is refused. |
| 7 | Release after a credit note / cancelled invoice | Issue it (VAT 150 → total 1,150), credit 115 (100 net + 15 VAT) → the card shows Billed 900, VAT billed 135, Total billed 1,035, Remaining 100 (before VAT); *Bill 1. …* bills exactly 100. Cancel an invoice → its net amount is free again. Two desks pressing *Bill* at once → one invoice. |
| 8 | The cap is before VAT | The card reads: *Agreed price (before VAT)* 3,000 · *Billed so far (before VAT)* · *VAT billed so far* · *Total billed (including VAT)* · *Remaining to bill (before VAT)* · *VAT on the agreed price for this patient now* · *Agreed price including VAT, for this patient now*. |
| 9 | Planned work never billed twice | Open a visit of the fixed plan, record the planned crown and an unplanned filling → the visit invoice holds the filling only; the crown is covered by the agreement. |
| 10 | Old plans unchanged | A plan accepted before 057 reads per session with no agreement row and bills item by item; an arrival of an old visit keeps its category. |
| VAT | Eligibility changes between invoices | Citizen patient, fixed plan by phase: bill phase 1 (VAT 0, total 1,000) and issue; change the patient's nationality to a foreigner; bill phase 2 → VAT 300, total 2,300; phase 1's invoice is unchanged; the cap stays on the net (remaining 0). Repeat the other way (foreigner first, then citizen). |

## Test results for the owner (Jest, one file per process; Vitest, 4 shards)

*Filled in after the gate — see the final report: concurrency (FU-008 two check-ins at once, two classifications at once, two desks billing at once), credit notes (SC-001 credit
and re-bill, partial credit note with VAT, release after a cancelled invoice) and clinic isolation (follow-up records, plan agreements, tenant tables, RLS contract, export, deletion).*

## Rollback

`prisma/rollback/20261030200000_follow_up_policy.sql`, `20261031100100_treatment_sessions.sql` and `20261031200100_pricing_agreement.sql` (each safe only before its first record; an enum value stays, unused).
