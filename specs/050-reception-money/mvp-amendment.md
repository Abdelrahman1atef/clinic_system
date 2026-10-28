# MVP Specification amendment — v1.48 (feature 050, reception money)

Target: `docs/mvp-specification-v1.md`. Line numbers are from the `clinic_system-047` working tree (v1.45). Re-locate them
after 048 (v1.46) and 049 (v1.47).

**Numbering assumptions**: 045 adds §12 rule 36, and 048 adds rule 37 and §21 *Billing* #17–#19. If those differ, take the
next free numbers.

**Applied 2026-10-28 (build)**: 048 added no §12 rule and no *Billing* rows, so in `docs/mvp-specification-v1.md` the rule
below is **§12 rule 37** (written here as 38) and the edge cases are **§21 *Billing* #17–#23** (written here as #20–#26).

## Document Version entry (prepend to the header block, line 3)

> **Document Version:** 1.48 (1.48 — 2026-10-28, feature 050 (reception money; the dentist's feedback of 2026-10-27,
> owner decisions 2026-10-28):
> - §20 new row **Income — Read** (Owner, Admin, Accountant; Doctor (a) own; never the Receptionist or Assistant). It covers
>   provider income, insurer receivables and the insurer-payment list.
> - Payments Read for the Receptionist becomes (a). Payments Read (a) = the payments and refunds the user recorded, in work
>   lists only; a patient's or an invoice's payments and the Today board stay whole.
> - §12 rule 38 *Own collections*: *My collections* and the hand-over slip, keyed on the recorded instant, never the
>   payment date. §12 rules 22 and 25 and §15 rule 16 amended; `GET /billing/collections`.
> - §6 *Default Roles* Receptionist and Doctor lines. §19 payments index. §20 notes and a data step for existing
>   organisations. §21 *Billing* #20–#26.)
> (1.47 — …)

## §6 *Default Roles & Permissions* (line 888 block)

| Line | Old | New |
|---|---|---|
| Doctor | `Billing (read), own schedule` | `Billing (read), own income, own schedule` |
| Receptionist | `Billing (read/create invoices)` | `Billing (read/create invoices, collect payments; own collections only — no doctors' income or insurer receivables)` |

## §12 Module 8 — Billing & Payments

**Rule 22 *Insurer receivables*** (line 3191). Append:
> *v1.48*: the receivables and the insurer-payment list need **Income Read** (§20). Doctors (a) see the receivables of
> their attributed invoices (rule 32) and no insurer-payment rows. Recording an insurer payment still needs Invoices Update.

**Rule 25 *Summaries*** (line 3203).
- Old: "daily cash summary (`GET /billing/cash-summary`, Payments Read) by method and receiver for a day and branch;
  provider income (`GET /billing/provider-income`, Invoices Read — doctors only their own) …"
- New: "daily cash summary (`GET /billing/cash-summary`, Payments Read) by method and receiver for a day (the payment date)
  and branch — *v1.48*: under Payments Read (a) only the reader's own rows, and `by_receiver` holds only the reader;
  provider income (`GET /billing/provider-income`, **Income Read** — doctors (a) only their own; naming another provider
  → 403) …" The rest is unchanged.

**New rule 38 — *Own collections*** (*v1.48*, after rule 37):
> 38. **Own collections** (*v1.48*, owner decisions 2026-10-28). `GET /billing/collections` (Payments Read; `date`,
>     `branch_id`, `received_by`) lists the payment and refund rows **recorded** by one person (`received_by`) whose
>     **`created_at` falls in that local day** of the organisation's time zone (default today), on invoices of the branch
>     (§6 rule 35's active branch by default).
>     - **Scope**: under (a) the person is always the reader, and `received_by` naming anyone else → 403. A full Payments
>       Read may name any member (default: the reader; unknown → 404).
>     - **Figures**: received, refunded and net **by method** with a count, totals, **cash to hand over** (cash received −
>       cash refunded), the number of invoices collected on, and each row's recorded time and payment date. A row whose
>       payment date differs from its recorded day is marked *back-dated*. A back-dated `payment_date` never moves a row
>       out of the day it was recorded.
>     - A refund belongs to the collections of the user who recorded it, not the original payment's.
>     - **Screen**: *My collections* («تحصيلاتي») is the sidebar entry of holders of Payments Read below full scope. Full
>       holders reach any person's collections from the cash summary's *By receiver* card.
>     - **Slip**: a bilingual *hand-over slip* PDF (§10 X5 report framework). It shows the clinic header, cashier (name,
>       employee number), branch, day, print time, totals by method, cash to hand over and the rows, with signature blocks
>       *Handed over by* / *Received by* (name, signature, time).
>     - Read-only: not audited, no report event (it is about no patient). A recorded and confirmed hand-over is not in v1.48.

**Endpoints (v1.17) block** (lines 3255–3259):
```
GET    /api/v1/insurance-companies/:id/receivables       # rule 22 (Income Read — v1.48; was Invoices Read)
GET    /api/v1/insurer-payments                          # rule 22 (Income Read — v1.48)
GET    /api/v1/billing/cash-summary                      # rule 25 (Payments Read; (a) own rows)
GET    /api/v1/billing/provider-income                   # rule 25 (Income Read — v1.48; was Invoices Read)
GET    /api/v1/billing/collections                       # rule 38 — date, branch_id, received_by (Payments Read)   (v1.48)
```

## §8 rule 25 *Who checked in, who took the fee* (line 1699) — clarification only
Append: "*v1.48*: any Payments Read scope, including (a), receives `fee_payments`. It is one appointment's payments
(the patient file), not a work list."

## §15 *Reporting Amendment* rule 16 (line 4057)
- Old: "**Provider income** (§12 rule 25, amended): billed and collected are attributed per the definition above …"
- New: "**Provider income** (§12 rule 25, amended; *v1.48*: Income Read — doctors (a) their own): billed and collected are
  attributed per the definition above …" The rest is unchanged.

## §19 Database indexes (after line 4413)
| Table | Columns | Type |
|---|---|---|
| payments | (organization_id, received_by, created_at) | B-Tree (*v1.48* — own collections, §12 rule 38) |

No new table or column.

## §20 Permission Matrix

**Rows** (the Invoices/Payments block, lines 4547–4553):

| Resource | Action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|---|
| Payments | Read | ✅ | ✅ | ❌ | ❌ | ✅ → **✅ (a)** | ✅ |
| **Income** *(v1.48, new)* | **Read** | ✅ | ✅ | ✅ (a) | ❌ | ❌ | ✅ |

**Notes**:
- Legend (a), line 4565, append: "*v1.48*: for **Payments**, (a) = the payments and refunds the user recorded
  (`received_by`), in the work lists — `GET /payments` without a patient or an invoice, the cash summary and *My
  collections*. A patient's or an invoice's payments, the invoice page, receipts and the Today board's `fee_payments` stay
  whole (the patient file, §6 rule 35). For **Income**, (a) = the user's own attributed income (§12 rule 32)."
- *v1.17* note, line 4595: replace "receivables need Invoices Read" with "receivables need Income Read (*v1.48*)", and
  "provider income needs Invoices Read — doctors (b) only their own encounters, summary figures" with "provider income
  needs Income Read (*v1.48*) — doctors (a) only their own".
- New note: "*v1.48* (feature 050, §12 rules 22, 25, 38):
  - **Income Read** covers `GET /billing/provider-income`, `GET /insurance-companies/:id/receivables` and
    `GET /insurer-payments`;
  - `GET /billing/collections` needs Payments Read (full: anyone's; (a): one's own);
  - collecting (*Check in and pay*, *Take payment*, *Pay*) still needs Invoices Create and Payments Create only;
  - the server maps every grant scope explicitly — a scope other than `all` never reads as everyone's.
  - **Data step**: existing organisations' system Owner, Admin and Accountant roles receive Income Read, and the Doctor
    receives (a). Every custom role holding Invoices Read receives Income Read at the matching scope (`all` → all,
    narrower → (a)). The system Receptionist's Payments Read becomes (a) where it is still `all`. Custom roles keep
    their Payments Read — the Owner reviews them in *Roles*."

## §21 Edge Cases — *Billing* (after line 4891; after 048's rows)

| # | Edge Case | Business Rule |
|---|---|---|
| 20 | *v1.48*: Payment recorded today with a back-dated payment date | In today's collections of its recorder, marked *back-dated*; the cash summary still places it on its payment date |
| 21 | *v1.48*: Payment recorded at 23:59 / 00:01 local time | Belongs to that local day of the organisation's time zone |
| 22 | *v1.48*: Refund of a payment another user took | In the refunder's collections; the original payment stays in its recorder's |
| 23 | *v1.48*: Receptionist (Payments Read (a)) asks for a colleague's payments or collections | `GET /payments?received_by=` → empty list; `GET /billing/collections?received_by=` → 403 |
| 24 | *v1.48*: Receptionist opens a patient's Billing tab or an invoice | Every payment of it, whoever took it, with receipts |
| 25 | *v1.48*: Receptionist working in two branches | Collections of the active branch; another branch's after switching; a branch outside her set → 404 |
| 26 | *v1.48*: Receptionist asks for provider income, receivables or the insurer-payment list | Refused (403) |
