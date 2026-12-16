# Feature Specification: Bill hand-off — *Send cash / insurance bill*, one free follow-up, *Collected by*

**Feature Branch**: `052-bill-handoff` | **Created**: 2026-10-28 | **MVP**: v1.50 (see [mvp-amendment.md](./mvp-amendment.md))

**Status**: Implemented on branch `052-bill-handoff` (uncommitted, gate not run) — AGENTS.md Lane 3 (H1 new rules, field, permission; H4 coverage snapshot, invoices per visit, consultation
fee; H8 closes `docs/todo-later.md:47-49` A8-2). Owner decisions of 2026-10-28 are final; build after 045–051 are merged.

**Input**: the dentist's feedback of 2026-10-27, items 1–3, and the design brief
`feedback-briefs-2026-10-28/g4-billing-handoff.md` (options D1a A, D1b A, D1c B, D2a A, D2b A, D3a A, D3b B). Code read on
`clinic_system-047` (ce8f70d: master + 046 + 047) and `clinic_system-045` (a50d251, minor-unit money); line numbers are 047's.
Implements MVP §5, §8 rules 21/27, §9 rules 9/21/23, §12 rules 13/14/16/19/27/29/35, §19, §20, §21 — `phases.md` Phase 6, a
new item "Bill hand-off (clinic feedback 2026-10-27, items 1–3)" after 051's.

## Owner decisions (2026-10-28)

- **D3a** — On the doctor's visit, *Send insurance bill* / *Send cash bill* while the visit stays **open**; the desk collects.
  *Send insurance bill* is offered only with an active insurance coverage on the visit day; the route is stored as
  `invoices.bill_as` (`coverage` | `cash`). Billing maths (`shared/billing-math.ts`) unchanged.
- **D3b** — Services added after the bill was issued go on a **supplementary** invoice of the same visit: the unique index
  becomes "at most one **draft** per visit" (closes A8-2). *Close visit* (= `POST /encounters/:id/complete`, renamed by 051)
  stays the end of the visit; only Owner / Admin reopen a closed visit (§9 rule 9, unchanged).
- **D1a–c** — Setting `Organization.free_follow_ups` (1–20; empty = no limit = today). When the allowance is used the next
  visit is a **new consultation** (new fee, new window). Only completed follow-ups **with no service done** use it. The
  14-day window stays editable. Exceptions: the existing 100 % discount (rule 30) or *Mark no charge* (rule 27).
- **D2a–b** — *Collected by* on each row of the visit's *Services* list (its invoice and who recorded its payments; names
  for Payments Read holders only, doctors see the paid state) and *Received by* on the invoice page's and Billing tab's
  payment tables.
- **Found problem** — cancelling a visit whose invoice is issued (or paid) is refused until the invoice is cancelled or
  fully credited (today `cancelDraftOfCancelledVisit` leaves it on a cancelled visit, `invoice.service.ts:1148-1172`).

## User Stories

### US1 — The doctor sends the bill; the desk collects while the visit is open (P1)
Dr Sara records two fillings. The patient is insured, so the Services step shows *Send insurance bill* and *Send cash bill*;
the patient prefers cash. One click: a cash draft (no insurer, no file discount) waits at the desk; the Today card / waiting
table row shows *Bill sent — Draft* with *Open invoice* and *Take payment*. The receptionist issues it and takes the money.
Sara adds a forgotten X-ray: the Services step says "1 service not on the bill" and offers *Send again*, which rebuilds
the draft — or, the first invoice being paid, prepares a **supplementary** draft for the X-ray only. Sara then presses
*Close visit*; a draft still open is refreshed with its route kept.

**Acceptance**: `POST /encounters/:encounterId/bill` `{ bill_as }` (Invoices Send) on an In-progress visit creates or rebuilds
the visit's one draft with that route (201 / 200); a cash patient sees one *Send bill* (`coverage` = rule 16 as today); a
visit with nothing to bill answers 409 `invoice.nothing_to_bill` naming why (free follow-up / covered by plan / paid at
check-in / no fee) and stores nothing; another doctor's visit 404; the Receptionist 403; a Completed visit 409
`invoice.visit_closed` (the desk uses *Create invoice*); a Cancelled one 409 `invoice.encounter_cancelled`.

### US2 — Work added after the bill is billed once, never lost (P1, closes A8-2)
The first invoice of the visit is issued (or paid). A later *Send*, or *Close visit* (also after an Owner/Admin reopen),
puts the visit's completed procedures that are on no live invoice on a supplementary draft — never the consultation again.

**Acceptance**: a visit may hold several live invoices but at most one draft (DB index); a procedure is never on two live
invoices (rule 14, unchanged); the supplementary draft is attributed to the visit's provider (rule 32) and numbered at issue
(rule 17); billing state, *Visits to invoice*, the consultation row (rule 35) and the Today card read "the visit's invoices".

### US3 — One free follow-up per consultation (P1)
The owner sets *Free follow-ups in the window* = 1 (Admin → Organisation). A patient's consultation on the 1st is followed
by a review on the 5th (no service — free follow-up). On the 9th the booking dialog, the walk-in fee and the board say *New
consultation*: the fee is charged at check-in (037/039) and a new 14-day window starts. Treatment sessions inside the
window (a procedure was done) never use the allowance.

**Acceptance**: `visitCategoryFor` returns `new_consultation` when the completed procedure-free follow-ups since the anchor
reach `free_follow_ups`; `null` keeps today's answer for every fixture case; only visits created afterwards change.

### US4 — Who collected each service (P2)
Each row of the visit's *Services* list shows its invoice (number and *Draft / To pay / Part paid / Paid* chip) and, for the
desk, Owner, Admin and accounts, who recorded its payments ("Mona +1") with the amount. The visit's own doctor sees the chip
and **who** collected on the visit's own and check-in invoices, without the amount, the method or the last payment time. The
invoice page and the patient's Billing tab show *Received by* on every payment.

**Acceptance**: `GET /encounters/:encounterId/billing` (Invoices Read; doctor (b) = own visits, else 404) maps every row to
its invoice. `collected_by` is the full record `{ id, name, name_ar, employee_number, amount, method, last_paid_at, count }`
for a Payments Read holder, the identity alone `{ id, name, name_ar, employee_number }` for the visit's own provider on the
visit's own and check-in invoices, and `null` for everyone else. `count` is how many payments the amount covers: the "+1" in "Mona +1". Invoice detail payments carry `received_by_user`.

*Owner decision 2026-12-16* (#54): "لو معاه ال permission ماشى غير كدا لا" — with the permission the amount is fine, without
it not. The rule is therefore about the permission, not the role: the same doctor sees the amount once Payments Read is
granted. `server/tests/billing/visit-billing.test.ts` pins all of it - "names who collected, net of refunds, for the
Accountant, the Owner and the Receptionist" (holders see `amount`/`method`/`count`), "shows the assigned doctor collector
identities for the visit and check-in invoices only" (the doctor's payload is the four identity fields and nothing else), and
"the amount needs Payments Read and not the role", which grants the same doctor the permission on the same visit and asserts
the amount appears.
Still open: whether the visit's receptionist should see the same as the doctor when her role carries no Payments Read - the
decision above answers the doctor and the permission, not that.

### US5 — A billed visit is not cancelled by mistake (P2)
Cancelling a visit whose invoice is issued answers 409 `encounter.has_issued_invoice` (number named) until that invoice is
cancelled (no money moved, rule 19) or fully credited (rule 20); a draft is still cancelled with the visit (rule 19).

## Requirements

- **FR-001** New pair **Invoices Send** (`invoices:send`, module `core.billing`): Owner ✅, Admin ✅, Doctor ✅ (a) own
  visits, Assistant / Receptionist / Accountant ❌. Data step grants it to existing organisations' system roles once;
  custom roles get none. No `is_provider` check: the grant and its scope decide (Owner/Admin may send for a doctor).
- **FR-002** `POST /api/v1/encounters/:encounterId/bill` — validator: `bill_as` ∈ {`coverage`, `cash`} (required); mounted
  beside `encounterInvoiceRoutes` (`app.ts:194`); self-audited (`audit.registry.ts:97` gains `bill`). Scope (a) → a visit
  of another provider 404; 047 `worksIn` → another branch 404; inactive patient 409 `errors.patient_inactive`.
- **FR-003** Under `lockPatientBilling`, with `encounterLines` (`invoice.service.ts:129-164`): (i) a live draft → its visit
  lines rebuilt, hand-added lines and the invoice discount kept, `bill_as` set, snapshot re-read (as `refreshInvoice`
  :1086-1130); if it would bill nothing and holds only visit lines it is cancelled as `invoice.nothing_to_bill` (rule 27)
  and the answer says so; (ii) no live invoice of the visit and something billable → new draft; (iii) only issued
  invoices and unbilled billable work → supplementary draft; (iv) only issued invoices, nothing new → 200 with the most
  recent, `unchanged: true` (a different route answers the warning `billing.route_frozen`); (v) nothing billable and no
  live invoice → 409 `invoice.nothing_to_bill` `{ reason }`; no reason is stored before *Close visit*. A race on the
  draft index answers with the winner. Answer `{ invoice (detail in the caller's scope), created, supplementary }`.
- **FR-004** `invoices.bill_as` (enum `InvoiceBillAs`, NOT NULL, default `coverage`). `snapshotOn` (:89-103) takes it:
  `coverage` = rule 16 unchanged (expired card → cash + `coverage_expired` + warning); `cash` = `file_type` cash, no
  insurer, no `discount_pct` / `copay_pct`. Every draft path keeps the stored route: refresh, re-completion, close.
- **FR-005** `PUT /invoices/:id` (Invoices Create, drafts only) accepts `bill_as` and re-snapshots + re-prices the draft;
  audited by the middleware as an invoice update (before/after).
- **FR-006** *Close visit* (`draftOnCompletion` :688-697): open draft → refreshed (route kept); no draft, issued invoice(s)
  and unbilled billable work → supplementary draft with the route of the visit's latest invoice; else unchanged (rule 27).
  `POST /encounters/:id/invoice` (:346-355) returns the open draft, else makes a supplementary draft when work is unbilled,
  else the latest live invoice; with no live invoice it behaves as today ("charging anyway").
- **FR-007** Index `invoices_encounter_live_key` (`migrations/20261006200000_billing/migration.sql:371`) → unique
  `(encounter_id) WHERE status = 'draft'` + plain `(encounter_id)` index. A supplementary invoice never carries a
  consultation line (the consultation goes only on a visit's first live invoice, or the check-in invoice — rule 29).
- **FR-008** "The visit's invoice" readers become plural: billing state (rule 27) = *invoiced* when any live invoice exists,
  showing the draft, else the most recent with a patient balance, else the most recent; `visitConsultation` (:371-395)
  reads the live invoice holding the consultation line; `todayInvoices` (:1317) / `todayBillingStates` (:720) pick the
  same; the `invoice` card field gains `source: 'visit' | 'check_in'` (`invoice.hooks.ts:59-70`); *Visits to invoice*
  `stale_draft` also lists In-progress visits whose sent draft is older than 2 days (`billing.repository.ts:112-131`) and
  shows the draft (:146); `waiveVisit` (:703-714) still refuses any live invoice.
- **FR-009** Today card / waiting table (`useTodayActions.tsx:106-120`): an In-progress card whose `invoice.source` is
  `visit` shows *Bill sent — Draft / To pay / Paid* with *Open invoice* (Invoices Read) and *Take payment* (draft: issue then
  pay, as `payDraft`). The appointment stays In-progress until *Close visit* (no §8 transition).
- **FR-010** Visit page Services step (`Encounter.tsx:575-602`), for `can('invoices','send')` on an open visit: *Send
  insurance bill* + *Send cash bill* when `can_bill_insurance`, else *Send bill*; afterwards one chip per live invoice,
  *Open invoice* (Invoices Read) and *Send again* with "n services not on the bill" when `bill_out_of_date`. *Close visit*
  stays where 051 put it; the hint `encounter.services.invoice_on_complete` is reworded.
- **FR-011** `Organization.free_follow_ups` SMALLINT NULL, CHECK 1–20; `PUT /organizations/:id` (Organization Write, Owner)
  accepts it (null clears; validator next to `follow_up_window_days`, `organization.validator.ts:22-30`); AdminOrg number
  field beside the window (`AdminOrg.tsx:172-189`). New clinics are created with **1** by the application (console
  provisioning, self-service sign-up, the bootstrap and demo CLIs, the dev seed — no database default); existing clinics
  keep **NULL** and get a recommended *Finish setup* item `free_follow_ups` (049, MVP §5 SR1/SR7, `/admin/org`, done once a
  number is chosen) (see Assumptions).
- **FR-012** `visitCategoryFor` (`shared/visit-category.ts:60-93`) gains `freeFollowUps: number | null`; a history entry
  gains `has_procedures` (≥ 1 completed procedure). After the window and case checks: count the anchor's later completed
  `follow_up` visits without procedures; when `freeFollowUps` is set and the count ≥ it → `new_consultation` (anchor
  null, so it anchors the next window once completed). `follow_ups_since` keeps counting every completed follow-up.
- **FR-013** Every caller passes the setting: `categoryOfNewVisit` (`encounter.service.ts:156-177`), `visitCategoryOf` and
  `boardCategories` (`encounter.visit-category.ts:46-52, 98-105`); `findVisitHistory` adds the procedure count
  (`encounter.repository.ts:48-79`); `findCategorySettings` (:83-84) reads the column; the category answer adds
  `free_follow_ups`. Fee, check-in invoice, 039 gate, walk-in fee and board follow (rule 14 unchanged).
- **FR-014** `GET /api/v1/encounters/:encounterId/billing` (Invoices Read; (b) own visits, else 404; read clinic-wide like
  rule 35): `{ can_bill_insurance, bill_out_of_date, unbilled_count, invoices: [{ id, invoice_number, status, bill_as,
  supplementary, patient_balance, insurer_balance, collected_by }], consultation (rule 35 answer), rows: { [procedure_id]:
  { invoice_id, via_plan } } }`. `collected_by` = per receiver of the invoice's patient payments `{ id, name, name_ar,
  employee_number, amount (net of refunds), method, last_paid_at, count (payments behind the amount) }` for Payments Read
  holders; the identity alone for the
  visit's own provider on the visit's own and check-in invoices (US4, owner decision 2026-12-16); `null` otherwise; insurer
  money not listed.
- **FR-015** Invoice detail payments gain `received_by_user` (person ref + employee number; `invoice.repository.ts:24`,
  `invoice.service.ts:910-917`); *Received by* column on `Invoice.tsx:438-444` and `BillingTab.tsx:221-227` (already in
  the list answer, `payment.service.ts:126`).
- **FR-016** `VisitServicesCard.tsx` (:145-148, `ConsultationRow` :241) gains *Collected by*: chip + names ("+n", a popover
  lists each payment) for Payments Read holders; "Not billed yet" for an unbilled row; nothing on a cancelled visit.
- **FR-017** Cancel guard: a new before-hook `beforeEncounterCancel` (`shared/clinical-hooks.ts`, propagates `AppError`)
  runs inside the cancel's transaction (`encounter.service.ts:413-415`); billing locks the visit's live invoices and
  refuses with 409 `encounter.has_issued_invoice` `{ invoice_id, invoice_number }` while one is issued / partially paid /
  paid / overdue and `credit_patient + credit_insurer < total`. A racing *Issue* either waits and refuses the cancelled
  visit (:1189) or wins and the cancel is refused.
- **FR-018** Reopen stays full scope (Owner, Admin — `encounter.service.ts:432-441`); 051's doctor *Closed* list offers none.
- **FR-019** en + ar keys (buttons, chips, refusal keys `invoice.nothing_to_bill_reason.*`, `invoice.visit_closed`,
  `encounter.has_issued_invoice`, `billing.route_frozen`, org field and hint, columns); help topic line on the visit bill.
- **FR-020** Money: no change to `billing-math.ts` or `billing-reference.json`; new amounts (net collected) use 045's
  `toUnits` / `fromUnits` (`shared/currency-context.ts:55-58`) and `money()`, never `toCents`.

## Success criteria

- **SC-001** The doctor hands a visit's bill to the desk in one click, without closing the visit; the desk sees it on the
  board within one refresh.
- **SC-002** After *Close visit*, every completed procedure of the visit is billed exactly once (a live invoice line, or its
  plan invoice), or the visit has a rule-27 reason — tested for send-then-add, send-pay-add, reopen-add.
- **SC-003** With `free_follow_ups` = 1 the second procedure-free follow-up in the window is charged as a consultation;
  with NULL every reference case of `visit-category-reference.json` answers as before.
- **SC-004** No visit is cancelled while an issued, uncredited invoice stands on it.
- **SC-005** A doctor never receives a payer's name, amount or method (*Collected by* `null`, invoice payments `[]`).

## Assumptions

- 051 is built: *Close visit* = complete (confirmation, empty-visit refusal), the doctor's *Open* / *Closed* lists. 045
  (minor units) and 046–047 are merged. 048–051 may add §9 / §12 / §21 rules first: new rule numbers are next-free.
- `free_follow_ups` (owner decision 2026-10-28): **new clinics are created with 1** by the application (console
  provisioning, self-service sign-up, the bootstrap and demo CLIs, `scripts/seed.ts` — no database default); **existing
  clinics keep NULL** — no data step rewrites organisation rows (H5), no clinic that did not choose it suddenly charges a
  consultation (H4), and it equals today's rule — and see a recommended (never blocking) *Finish setup* item
  `free_follow_ups` (049's list, link `/admin/org`, done once a number is chosen). The owner's clinic sets 1 in Admin →
  Organisation (one field, audited — `docs/owner-actions.md`).
- *Send* never moves the appointment; the Receptionist does not pull an open visit's bill (no Invoices Send); no bell
  notice to the desk (later, if asked); a check-in invoice keeps the consultation (rule 29).

## Out of scope

Splitting one visit between cash and insurance per line (brief D3a B); a paid-follow-up fee (D1b B); per-doctor limits.
