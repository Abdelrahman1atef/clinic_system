# Reception and doctor notes — triage (tester's WhatsApp notes, 2026-10-19 → 2026-10-22)

Source: the owner's brother tested the reception and doctor flows on the development build (quick sign-in users) and sent
20 notes in Arabic. This page triages each one against `master` at `03b3fac` (MVP spec v1.30). Branch:
`bugfix/reception-notes`. Arabic wording is authoritative; the summaries below are translations.

Classification: **done** (already fixed on `master`), **bug**, **small change** (spec already allows it; fixed on this
branch), **decision** (needs the owner and a spec amendment — see *Owner decisions* below).

## Triage

| # | Note (short) | Story | What the code does today | Class | Plan |
|---|---|---|---|---|---|
| N1 | A new doctor user received the patient reception sent; the two quick sign-in doctors seem unlinked as providers | US-REC-04, US-ADM-01 | Fixed 2026-10-19 (`4108cc7`): the seed marks its doctors *Provider* (`server/scripts/seed.ts:108-121`, repairs on re-run) and Users → *Edit roles* turns *Is Provider* on with the Doctor role (`client/src/pages/AdminUsers.tsx:440-445`). Left over: the walk-in dialog silently pre-selects the first provider (`client/src/components/appointments/WalkInCheckInDialog.tsx:41`), so with several doctors a patient goes to whoever sorts first unless reception notices | done + small change | Pre-select only when there is exactly one provider; otherwise reception must choose |
| N2 | The dashboard's waiting list is unrelated to the nav bar's waiting list | US-REC-11 | Fixed 2026-10-19 (`4108cc7`): «غرفة الانتظار» (patients in the clinic) vs «قائمة انتظار الحجز» (waiting for a slot), with a link and count (`client/src/components/dashboard/WaitingList.tsx:12-37`) | done | — |
| N3 | Visit page: patient card + compact visit card side by side, visit history under them, then buttons Diagnosis, Services, Dental chart, Perio chart… | US-DOC-03 | Built 2026-10-19 (`3106726`, MVP §9 rule 16 revised): cards side by side, *Earlier visits*, button bar `complaint, findings, procedures, chart, perio, plan, documents, summary` (`client/src/pages/Encounter.tsx:66, 706-783`) — the requested order, with *Complaint and notes* first | done (rest = decision) | Remaining wishes (drop or merge buttons, smaller cards) → *Owner decisions* D1 |
| N4 | Powerful, but access must be easier | all | General; the concrete items are N5–N19 | — | Covered by the shortcuts below |
| N5 | Patient card and visit card must be smaller | US-DOC-03 | Two full `DetailCard`s with a 2-column grid of labelled rows (`Encounter.tsx:707-777`) | small change | Compact cards: label/value on one line, tighter padding (client only) |
| N6 | Services added in the visit, but no button to send the invoice | US-DOC-06, US-DOC-10, US-REC-09 | The visit's draft invoice is made on *Complete visit* (§12 rule 13, `server/src/modules/invoice/invoice.service.ts:478`); the *Services* section shows no invoice action or hint (`Encounter.tsx:862-922`) | small change | *Services* section footer: open visit → "the invoice goes to reception when you complete the visit" + *Complete visit*; completed → invoice status + *Open invoice* / *Create invoice* |
| N7 | Services: selection boxes, select all, delete | US-DOC-06 | One *Edit* per row; a service is removed by *Cancel procedure* inside its dialog (`components/encounters/ProcedureDialog.tsx:320`, `PUT /procedures/:id` status `cancelled` — procedures are cancelled, never deleted) | small change | Row checkboxes, *Select all*, *Cancel selected* (confirmed) through the same endpoint |
| N8 | Reception's invoices: the doctor who did the service is not shown | US-REC-09 | The list/detail `provider` is the visit's provider only (`invoice.service.ts:597`); a plan invoice shows "—" although §15 attribution gives it to the plan's provider; a hand-made invoice (patient → *Billing* → *Create invoice*, `components/billing/BillingTab.tsx:84-94`) has no visit and no doctor at all | bug (plan invoices) + see N16 | `provider` = attribution (visit's provider, else the plan's); hand-made invoices explained under N16 |
| N9 | Invoice needs a *Confirm payment* button; reception discount at payment behind an on/off permission | US-REC-09 | *Record payment* exists on the invoice page and the patient's Billing tab, only for issued invoices (`pages/Invoice.tsx:102`); the Invoices list rows have only *Open* (`pages/Invoices.tsx:210-218`); a draft must be opened and issued first. Discount: invoice-level discount on a draft is already Invoices Create (reception, `Invoice.tsx:574`); after issue only a credit note (Invoices Update — not reception) | small change + decision | *Take payment* on the list rows and the waiting-room card (issue + pay in one dialog for a draft); discount permission → D2 |
| N10 | Shrink cards so the doctor sees the waiting room without scrolling | US-REC-11 | Dashboard order (§8 rule 19): *My card* + search, *Today at a glance* (tall, ~350 px), then the waiting room (`components/dashboard/ClinicDashboard.tsx:73-87`) — below the fold at 1366×768 | small change | Compact *My card*, search and figures; the order stays as the spec says |
| N11 / N19 | Waiting room needs a day picker (yesterday's patient comes back today) | US-REC-11, US-REC-04 | The dashboard's day is fixed at load (`ClinicDashboard.tsx:41`); the board API already takes a date (§8 rule 18) and the *Today* page has a picker (`pages/Today.tsx:83-92`) | small change | Previous / date / next / *Today* in the waiting-room header; another day is read-only (opens the pre-visit panel, no actions). Carrying an unpaid consultation to the next day → D5 |
| N12 | National ID optional now, needed later for insurance; translate names on language switch, or keep ID data as entered? | US-REC-01 | `national_id` optional (§7); English and Arabic names are separate fields, shown in the reader's language when present (`utils/names.ts`); no machine translation | decision | → D3 |
| N13 | *Register and open a consultation* → pick provider → price shows → pay → patient appears as *Paid* in reception's and provider's waiting room | US-REC-01, US-REC-04, US-REC-09 | *Register and book* only (`pages/AddPatient.tsx:142`); walk-in check-in from the patient page (`WalkInCheckInDialog.tsx`); the consultation is billed when the doctor completes the visit (§12 rules 13-14) — nothing can be paid before | decision | → D4 |
| N14 | Make walk-in attendance work first (reception ↔ doctor linked), appointments later | US-REC-04, US-DOC-02 | Walk-in check-in books the next free slot today and checks in (`WalkInCheckInDialog.tsx:51-77`); it is reached only from the patient page | decision (+ shortcut) | → D4 |
| N15 | Doctor's interface changed but still crowded | US-DOC-01..03 | See N5, N10, N17 | small change | Same compaction pass |
| N16 | Payment status not visible to the doctor; reception confirmed payment, doctor's income is 0 and the doctor's Invoices page is empty | US-DOC-12, US-REC-09 | **Cause**: income and the doctor's invoice list follow the visit (`server/src/shared/attribution.ts:13-18`, `invoice.repository.ts:65`); the fee can only be collected after *Complete visit* (§12 rule 13), so reception collected it on a hand-made invoice from the patient's *Billing* tab (`BillingTab.tsx:84-94` → `POST /invoices`, `invoice.service.ts:563-575`, `encounter_id` and `treatment_plan_id` null). That invoice belongs to no doctor (income 0, not in the doctor's list, "—" as provider), and when the doctor completes the visit the visit's own draft charges the consultation a second time. In the spec's flow (visit completed → draft → issue → pay) income and the doctor's chip work | bug (flow gap) + decision | Make the visit path short (*Take payment* on the waiting-room card of a finished visit: issue + pay), say in the Billing tab that a hand-made invoice is not a visit's invoice; paying before the visit → D4 |
| N17 | Compact UI: user card, patient search, branch info; the waiting room matters most | US-REC-11 | See N10; branch info sits in the top bar | small change | Same compaction pass |
| N18 | Walk-in recorded as a consultation, but no way to confirm the consultation fee payment | US-REC-04, US-REC-09 | Same cause as N16: no invoice exists until the visit is completed; afterwards the card shows *Open invoice* and *Record payment* appears only once someone issues the draft on the invoice page (`components/appointments/TodayCard.tsx:89-91`) | small change + decision | *Take payment* (issue + pay, 2 clicks) on the finished visit's card; paying at check-in → D4 |
| N20 | Wants a real-life joint test session with the owner | — | — | owner | Owner to schedule (`docs/todo-later.md`) |

## Status on this branch

| Note | Result | Commit |
|---|---|---|
| N1 | Done on `master` (`4108cc7`); walk-in dialog no longer pre-selects a doctor when there are several | `f6a7bba` |
| N2 | Done on `master` (`4108cc7`) | — |
| N3 | Done on `master` (`3106726`); the rest → D1 | — |
| N5 | Compact patient and visit cards on the visit page | `c639180` |
| N6, N7 | Services: boxes, *Select all*, *Cancel selected*; invoice hand-off line with *Complete visit* / *Open invoice* | `5006dca` |
| N8 | Plan invoices name the plan's doctor (list and invoice); hand-made invoices → N16 | `f7b8cc4` |
| N9 | *Take payment* / *Record payment* on the Invoices list rows; discount permission → D2 | `f898c94` |
| N10, N15, N17 | Compact dashboard: My card, search, figures folded on short screens, tighter gaps | `7105575` |
| N11, N19 | Waiting-room day picker, other days read-only; carrying a paid consultation → D5 | `53f2879`, `833d75f`, `7b40923` |
| N12 | → D3 | — |
| N13, N14 | → D4 | — |
| N16 | Cause found (hand-made invoice has no visit or doctor; double charge on completion). Billing tab explains it; visit path shortened (*Take payment*); paying first → D4; doctor's list vs income → D6 | `f9ea541`, `f898c94`, `f7b8cc4` |
| N18 | *Take payment* on the finished visit's card: review, issue and pay in two clicks; paying at check-in → D4 | `f898c94` |
| N20 | Owner action | — |

Stories updated: US-REC-04 step 6, US-REC-09 (shortcut), US-REC-11 step 4, US-DOC-06 steps 7–8 (EN and AR).

## Owner decisions

Each needs an MVP spec amendment before code (AGENTS.md B4/B6/B7).

**Decided 2026-10-22 (owner: "the open Q make your recommendations")** — every recommendation below is accepted: D1
recommended, D2 **B**, D3 **B**, D4 **B** (consultation line skipped on completion when the check-in invoice exists),
D5 **A**, D6 recommended. Built as feature 037 (`specs/037-reception-decisions`, MVP v1.33 §12 rules 28–32, §7 rule 13,
§8 rule 21, §9 rule 16) on top of this branch: D1 earlier visits folded to two rows; D2 the `invoices:discount` grant and
*Maximum discount per invoice (%)*; D3 the ID type, required with insurance, Arabic names and the ID on the patient forms;
D4 the check-in invoice — *Check in and pay*, *Walk-in* in the waiting room, *Register and check in*, the chip on the
card, no second consultation charge on completion; D5 the next-day follow-up in the guide; D6 the doctor's own plan and
check-in invoices in their list. The *Today at a glance* fold on short screens (N10) stays as built.

### D1 — Visit page beyond the 2026-10-19 layout (N3, N5, N15)

The requested order already exists. Open points: which buttons to drop or merge (e.g. *Treatment plan* and *Documents*
under one *More* button; *Complaint and notes* folded into *Diagnosis*), and whether the earlier-visits list should be
collapsed by default.
- **Recommended**: keep all eight buttons (each is a separate job) but collapse *Earlier visits* to its first two rows
  with *Show more*; decide the rest in the joint session (N20) by watching a real visit.

### D2 — Discount at payment, behind a switchable grant (N9)

Today: reception may discount a **draft** (invoice-level discount, Invoices Create); an **issued** invoice is frozen and
only a credit note (Invoices Update — Owner, Admin, Accountant) lowers it (§12 rules 17, 20).
- A. Keep as is; tell reception to discount before issuing (in the *Take payment* dialog the draft is still editable).
- B. **New grant `invoices:discount`** (Owner, Admin, Accountant on; Receptionist off by default, switchable per role in
  *Roles*), required for any discount on a draft; optional *maximum discount %* in Billing settings. The *Take payment*
  dialog shows a discount field only with the grant.
- C. Allow a "settlement discount" after issue as a credit note by reception, capped.
- **Recommended: B** — the clinic decides per role, the discount stays on the invoice before its number (no credit notes
  for bargaining), and an e-invoice is never altered (rule 17).

### D3 — Names and identity documents (N12)

- A. Machine-translate/transliterate names when the language changes.
- B. **Keep identity data exactly as entered**: the Arabic name as on the national ID, the English name as on the passport
  (both optional fields already exist); the interface shows the reader's language when filled, the other otherwise.
  Add an *ID type* (national ID / Iqama / passport / border number) next to `national_id`, still optional at
  registration, and make it **required when an insurance coverage is added** (§7 rule 13).
- **Recommended: B** — insurers and e-invoices match the document's spelling; a transliteration can disagree with the
  card and reject a claim. Insurance patients are not affected as long as the number and type are captured at coverage time.

### D4 — Pay the consultation before the doctor (N13, N14, N16, N18)

Today the consultation fee is billed when the doctor completes the visit (§12 rules 13-14, one live invoice per visit).
The tester's clinic works the Egyptian way: the patient pays the fee at reception, then waits.
- A. Keep billing at completion; reception collects after the visit (now 2 clicks with *Take payment*). Simple, no spec
  change, but does not match the clinic's habit.
- B. **Check-in invoice**: *Walk-in check-in* (and check-in of a booked patient) shows the provider's fee for the visit
  category (§12 rule 14) and offers *Check in and take payment*: the visit's invoice is created and issued at check-in
  with the consultation line, linked to the appointment and later to the visit (attributed to the provider), and paid;
  the waiting-room card shows *Paid*. On completion the procedures go on a second invoice of the same visit (needs the
  "one live invoice per visit" rule relaxed to "one consultation invoice + one procedures invoice") or the consultation
  line is left out of the completion draft when already paid. Also: *Register and check in* next to *Register and
  book* (N13), and a walk-in button on the dashboard (N14).
- C. Deposit: take money on account at check-in (unallocated credit) and apply it to the visit's invoice on completion.
- **Recommended: B**, with the consultation line skipped on completion when the appointment's check-in invoice exists —
  it matches the clinic, keeps attribution to the doctor, and never charges twice. Needs: §8/§12 amendment (check-in
  invoice, payment state on the Today card for doctors), a data link appointment → invoice, tests for the double-charge
  rule, and the e-invoice consequences (the check-in invoice is a real issued invoice).

### D5 — A consultation that continues the next day (N11, N19)

A patient who left yesterday after paying and returns today should not pay again.
- A. Reception finds yesterday's card with the new day picker and books today's visit as a free follow-up (fee 0 by
  default for `follow_up`, §12 rule 14) — works today without a change once D4 exists.
- B. A "continue yesterday's consultation" action that moves yesterday's checked-in, never-started appointment to today.
- **Recommended: A** — no new state; the follow-up fee setting already expresses it.

### D6 — Doctor's invoice list vs *My income* (N16, found while tracing)

*My income* counts the doctor's visits and their treatment plans' invoices (§15 attribution); the doctor's Invoices list
and invoice page show only the visits' invoices (plan invoices are deliberately hidden from doctors,
`invoice.service.ts:1147-1153`).
- **Recommended**: list the plan invoices of the doctor's own plans too (summary scope, no payment rows), so the list
  explains the income figure — a §20 (b) clarification.

### Owner action — N20

Schedule a real-life joint session with the tester (reception and doctor side by side), after this branch is merged.
