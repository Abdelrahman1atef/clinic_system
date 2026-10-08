# Feature Specification: Billing and Payments

**Feature Branch**: `022-services-billing-payments`

**Created**: 2026-10-01

**Status**: Draft

**Input**: User description: "Billing and payments — implements Spec §12 Module 8 (Service, ServiceCategory, Invoice, InvoiceItem, Payment entities; invoice status state machine; business rules 1–11 including sequential yearly invoice numbers, 15% VAT default, price snapshots and partial payments; all service, invoice, item and payment endpoints), the Invoice row of §18, the §20 Services/Invoices/Payments rows and §21 Billing edge cases 1–6, as MVP amendment v1.17; covers phases.md Phase 4 (all items). Builds on 021: invoices from an encounter or a treatment plan; the encounter's fixed visit category decides the consultation charge; the patient's current coverage splits each invoice into patient and insurance shares (expired card → cash with a warning; insurance shares tracked per company as receivables; claims out of scope); the patient's debt fills 021's reserved places; *Create invoice* in *Next steps*; *Record payment* from the hub and the dashboard; *My income* on the doctor card. Service admin with `dental_kind`; Service status becomes an enum. Bilingual PDF invoices and receipts through 021's report pipeline. RBAC per §20, audit per §17, English and Arabic." (Full prompt in `specs/README.md` § 022.)

**Source**: MVP Phase 4 (Finance) is the next roadmap item after 021 (owner, 2026-10-01: "finish this point and start
the billing spec"). 021 prepared the ground: the patient hub keeps a place for the balance, the pre-visit patient card
a place for the debt, the visit's *Next steps* a place for *Create invoice*, and the doctor's dashboard card a place
for *My income*; every visit fixes its category (new consultation or follow-up) and every patient has a current file
type and coverage (cash, discount, insurance with co-pay percentages). Today the system records procedures with
price snapshots but cannot invoice, take payments, or show what a patient owes; the services catalogue is
read-only with free-text status.

**Spec sections implemented**:
- §12 Module 8: Service, ServiceCategory, Invoice, InvoiceItem, Payment; the invoice state machine; rules 1–11; the
  endpoints — amended (v1.17) for coverage split, consultation charges, credit notes and insurer receivables.
- §7: the patient balance and financial summary (`/patients/:id/balance`, `/outstanding`), shown in 021's places.
- §11: invoice ↔ treatment plan linking (rule 9: plan financial data feeds invoices).
- §18: the Invoice row (and new Credit Note / Insurer Payment rows if any).
- §19: billing tables and indexes. §20: Services, Invoices, Payments rows (+ insurer receivables). §21: Billing edge
  cases 1–6 and new ones. §17: every billing write audited.

**phases.md items covered**: Phase 4 — Service catalog CRUD, Service categories, Invoice generation, Invoice items
management, Invoice state machine, Payment recording, Partial payments, Patient balance tracking, Refund processing,
Invoice to Treatment Plan linking, Billing UI pages, Patient financial summary.

**MVP spec amendment (v1.17, to be applied before planning — constitution I)**: §12 coverage split per line, the
consultation charge rule, credit notes, insurer receivables and insurer payments, provider income summary; §7
balance; §18; §19; §20; §21.

**Builds on**: 021 (visit category, coverage, insurance companies, hub/dashboard places, report pipeline), 011
(treatment plans and accepted prices), 009 (procedures with price snapshots). 021 must be implemented first.

**Out of scope**:
- Submitting claims to insurers, pre-authorisation, e-invoicing integration with tax authorities (ZATCA/e-invoice
  QR is noted as a later step), online card payments and payment gateways.
- Inventory and the cost of materials; doctor commission and payroll (the income summary reports billed and
  collected amounts only).
- Messaging invoices or payment reminders to patients (communication, 023).
- Revenue reports beyond the doctor's own income summary and the daily cash summary (reporting, 025).

## Clarifications

### Session 2026-10-01

- Q: How is the consultation charge priced? → A: **Per doctor.** Each provider has a new-consultation fee and a
  follow-up fee; when a doctor has none, the clinic's default applies.
- Q: What does a follow-up cost? → A: **Free by default**, with a follow-up fee kept in the billing settings (clinic
  default and per doctor) that the Owner and the Admin (manager) can change.
- Q: How is VAT applied? → A: **The organisation's rate (default 15 %) on taxable lines, except patients whose
  nationality is the clinic's country (e.g. Saudi citizens), who pay 0 %** — an exemption the organisation can switch
  on or off.
- Q: When is the draft created and how is the insurer's share billed? → A: **Completing a visit creates its draft
  automatically** (the desk reviews and issues it); **one invoice** shows the patient's and the insurer's shares;
  insurer shares are receivables per insurance company.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The clinic keeps its price list (Priority: P1)

An administrator maintains the services the clinic charges for: code, name in English and Arabic, category, price,
duration, what it does to a tooth (dental kind), whether it is a consultation, and whether it is active. Categories
(for example Preventive, Restorative) group them, in both languages, in a chosen order. Prices changed later never
change invoices already made.

**Why this priority**: every invoice line comes from a service or a recorded price.

**Independent Test**: create a category and three services, deactivate one, change a price, and confirm the booking,
procedure and plan dialogs offer only active services with the new price while an old invoice keeps the old price.

**Acceptance Scenarios**:

1. **Given** an administrator, **When** they add a service with a code already used in the organisation, **Then** it
   is refused.
2. **Given** a deactivated service, **When** any dialog lists services, **Then** it is not offered, and records that
   used it still show its name.
3. **Given** a service price change, **When** an existing invoice is opened, **Then** its lines show the old price.
4. **Given** a receptionist, **When** they open the services page, **Then** they can read but not change it.

---

### User Story 2 - Invoice a visit in one step (Priority: P1)

When a visit is completed, its draft invoice is prepared automatically; *Open invoice* (in the visit's *Next steps*,
on the dashboard's *Done* card, or in the patient hub) opens it, and *Create invoice* prepares one for visits
completed before billing existed. The draft has a consultation line priced by the visit category and the doctor's
fees (new-consultation fee, or the follow-up fee — free unless the clinic set one), a line for each completed
procedure with its recorded price, discount and tooth, and the patient's
coverage applied. The receptionist or accountant reviews it, adds or removes lines while it is a draft, and issues
it. A visit is invoiced once; a second attempt opens the existing invoice.

**Why this priority**: it is the daily flow of the front desk and the reason billing exists.

**Independent Test**: complete a visit with two procedures for a cash patient, create the invoice from *Next steps*,
check the lines and totals with VAT, issue it, and try to invoice the visit again.

**Acceptance Scenarios**:

1. **Given** a new-consultation visit with two procedures, **When** it is completed, **Then** a draft exists with the
   doctor's new-consultation fee and both procedures at their recorded prices, the subtotal, discount, VAT and total.
2. **Given** a follow-up visit and no follow-up fee set, **When** the draft is prepared, **Then** there is no
   consultation line (FR-005: omitted when the fee is 0) and procedures are still charged; **Given** the clinic set a
   follow-up fee of 50, **Then** the line is 50. **Given** (*2026-10-08*) no procedure either, **When** the visit is
   completed, **Then** no draft is made and the visit is *No charge — free follow-up* (FR-005b).
3. **Given** a Saudi patient in a Saudi clinic with the citizen exemption on, **When** the draft is prepared,
   **Then** VAT is 0; for a non-Saudi patient VAT is 15 %.
4. **Given** a draft, **When** a line is added, changed or removed, **Then** totals update; **When** it is issued,
   **Then** it gets the next yearly number and its lines can no longer change.
5. **Given** a visit that already has an invoice (not cancelled), **When** *Create invoice* is pressed again, **Then**
   the existing invoice opens.
6. **Given** a cancelled procedure, **When** the draft is prepared, **Then** it is not included.

---

### User Story 3 - Take payments, including partial ones (Priority: P1)

The receptionist records a payment against an issued invoice — cash, card, bank transfer or other — with an
optional reference. The patient may pay part; the invoice becomes partially paid, then paid. A receipt prints in the
interface language. A payment can never exceed what the patient still owes on that invoice.

**Why this priority**: collecting money is the second half of the front desk's billing work.

**Independent Test**: pay an invoice of 500 in two payments of 200 and 300, print both receipts, and try to pay 1
more.

**Acceptance Scenarios**:

1. **Given** an issued invoice with a patient share of 500, **When** 200 is paid, **Then** it becomes partially paid
   with 300 outstanding.
2. **Given** 300 outstanding, **When** 300 is paid, **Then** it becomes paid.
3. **Given** a paid invoice, **When** another payment is attempted, **Then** it is refused (§21 Billing #1).
4. **Given** a cancelled invoice, **When** a payment is attempted, **Then** it is refused (§12 rule 8).
5. **Given** a payment, **When** *Print receipt* is chosen, **Then** a bilingual PDF receipt with the payment number,
   amount, method and remaining balance is produced.

---

### User Story 4 - Coverage splits the bill (Priority: P1)

The patient's current coverage applies when the draft is prepared: cash pays everything; *discount* takes the
discount percentage off each line; *insurance* splits each line into the patient's share (the co-pay percentage, or
the medication co-pay percentage for medication lines) and the insurance company's share. The invoice shows both
shares; the patient owes only theirs. An expired card is treated as cash with a visible warning, which the user may
override by updating the coverage first. The coverage used is copied onto the invoice so later changes do not alter
it.

**Why this priority**: the owner records coverage now (021) so that billing splits invoices correctly.

**Independent Test**: invoice the same visit for an insured patient (co-pay 20 %), a discount patient (10 %), and a
patient whose card expired yesterday; check each split and the warning.

**Acceptance Scenarios**:

1. **Given** an insured patient with co-pay 20 % and a line of 1,000, **When** the draft is prepared, **Then** the
   patient share is 200 and the insurance share 800 (before VAT rules).
2. **Given** a medication line and a medication co-pay of 30 %, **When** split, **Then** the patient pays 30 % of it.
3. **Given** an expired card, **When** the draft is prepared, **Then** it is billed as cash and a warning says why.
4. **Given** an issued invoice, **When** the patient's coverage changes, **Then** the invoice keeps the coverage it
   was issued with.

---

### User Story 5 - Everyone sees what the patient owes (Priority: P1)

The patient's balance — billed, paid, outstanding (patient share), and insurance pending — appears in the hub header,
the pre-visit patient card, the hub's Overview and a new *Billing* tab with invoices, payments and a printable
statement. Booking a patient who owes money shows a warning, without blocking (§21 Patient #2).

**Why this priority**: the owner's notes ask for the debt on the patient card before the visit.

**Independent Test**: create invoices and payments for a patient and check the four places show the same figures;
book them and see the warning.

**Acceptance Scenarios**:

1. **Given** two issued invoices with 300 outstanding in total, **When** the hub opens, **Then** the header shows 300
   owed and the *Billing* tab lists both invoices.
2. **Given** a patient who owes money, **When** they are booked, **Then** the booking dialog warns and still books.
3. **Given** a doctor, **When** they view the patient, **Then** they see the summary only (§20 (b)), not payment
   details.

---

### User Story 6 - Invoice a treatment plan (Priority: P2)

From an accepted treatment plan the accountant or receptionist invoices the whole plan, one phase, or selected
completed items, at the plan's locked prices; the plan shows how much is billed and paid. Items already invoiced
(directly or through their visits) are not invoiced twice.

**Why this priority**: long treatments are often billed per phase.

**Independent Test**: invoice phase 1 of an accepted plan, complete a visit that performs a phase-1 item, and confirm
the visit's draft does not charge it again.

**Acceptance Scenarios**:

1. **Given** an accepted plan, **When** *Invoice phase 1* is chosen, **Then** a draft contains phase 1's items at the
   accepted prices and links to the plan.
2. **Given** an item invoiced through the plan, **When** its visit is invoiced, **Then** that item is left out with a
   note.
3. **Given** several invoices for one plan, **When** the plan opens, **Then** it shows billed, paid and remaining
   amounts (§21 Billing #6).

---

### User Story 7 - Refunds, cancellations and credit notes (Priority: P2)

The accountant refunds part or all of a payment with a reason (never more than was paid). A draft or an issued
invoice without payments can be cancelled with a reason. When a procedure on an issued invoice is cancelled, a
credit note reduces what is owed instead of editing the invoice (§21 Billing #5).

**Why this priority**: mistakes and changes of mind must be correctable with a clean trail.

**Independent Test**: refund 100 of a 300 payment, try to refund 250 more, cancel an unpaid invoice, and issue a
credit note for a cancelled procedure.

**Acceptance Scenarios**:

1. **Given** a payment of 300, **When** 100 is refunded, **Then** the invoice's paid amount drops by 100 and its
   status follows.
2. **Given** 200 left refundable, **When** 250 is requested, **Then** it is refused (§21 Billing #2).
3. **Given** an issued invoice with payments, **When** cancel is attempted, **Then** it is refused; payments must be
   refunded first.
4. **Given** a cancelled procedure on an issued invoice, **When** the accountant creates a credit note, **Then** the
   patient's and insurer's shares owed are reduced and the credit note has its own number.

---

### User Story 8 - Insurance receivables (Priority: P2)

The accountant sees, per insurance company, the insurance shares owed on issued invoices, records the company's
payments (one payment can cover many invoices), and sees what is still pending and how old it is.

**Why this priority**: insurance shares are money owed to the clinic; without tracking they are lost.

**Independent Test**: issue three insured invoices, record one company payment covering two of them, and check the
company's pending amount and ageing.

**Acceptance Scenarios**:

1. **Given** three insured invoices, **When** the company's page opens, **Then** it lists their insurance shares and
   the total pending.
2. **Given** a company payment of 1,500 allocated to two invoices, **When** saved, **Then** each invoice's insurance
   share is reduced and the allocation is recorded.
3. **Given** an allocation larger than an invoice's insurance share, **When** saved, **Then** it is refused.

---

### User Story 9 - Overdue invoices and the daily cash summary (Priority: P2)

Invoices with a due date that passes with money still owed become *overdue* automatically. The accountant lists
overdue invoices and prints a daily cash summary (payments received by method and by user for a day and branch).

**Why this priority**: follow-up of unpaid invoices and closing the cash drawer.

**Independent Test**: issue an invoice due yesterday, check it shows as overdue, and print today's cash summary after
two payments.

**Acceptance Scenarios**:

1. **Given** an issued invoice due yesterday with a balance, **When** invoices are listed, **Then** it is overdue.
2. **Given** an overdue invoice fully paid, **When** paid, **Then** it becomes paid.
3. **Given** payments today, **When** the cash summary is printed, **Then** totals by method and receiver match the
   payments.

---

### User Story 10 - A doctor sees their own income (Priority: P2)

*My income* on the doctor's dashboard card opens the provider's billed and collected amounts for a period (default:
this month) — by day and by service — for invoices of their visits. Owners and accountants can open it for any
provider.

**Why this priority**: the owner asked for it on the doctor card; deeper reports come with reporting (025).

**Independent Test**: invoice visits of two doctors, pay some, and check each doctor's *My income* and the owner's
view of both.

**Acceptance Scenarios**:

1. **Given** a doctor with invoiced visits, **When** they open *My income* for this month, **Then** billed and
   collected totals match their invoices and payments.
2. **Given** a doctor, **When** they try another doctor's income, **Then** it is refused.

---

### Edge Cases

- Overpayment: refused (§21 #1). Refund above paid: refused (§21 #2). Zero-total invoice: allowed and issued as paid
  (§21 #3). Discount above line total: refused (§21 #4). Procedure cancelled after issue: credit note (§21 #5).
  Several invoices for one plan: allowed (§21 #6).
- Two users invoicing the same visit at once: only one invoice is created; the other user gets the existing one.
- A payment recorded while another user edits the draft: payments are only for issued invoices; drafts have none.
- Rounding: every amount is rounded to 2 decimals per line; shares are rounded so patient + insurer = line total
  exactly (the remainder cent goes to the patient share).
- VAT with coverage: VAT is computed per share on the taxable amount; the invoice shows VAT per share and in total.
- Expired card at invoice time but valid at visit time: the coverage on the visit day applies; no warning is shown
  (the coverage was valid for the care billed).
- Discount coverage plus a manual discount on a line: the manual discount applies first, then the coverage discount.
- A year boundary: invoice numbers restart at 00001 each year, per organisation, without gaps or duplicates under
  concurrent issues.
- Cancelled invoice: keeps its number; numbers are never reused.
- A patient merged or marked inactive: invoices stay; new invoices for inactive patients are refused, payments on
  existing invoices are allowed.
- Currency: the organisation's currency; one currency per organisation.
- Plan amendment after part was invoiced: invoiced items stay on their invoices; the amended plan's new items are
  invoiceable.
- Refund on an invoice with an insurance share: refunds return only the patient's money.
- (*2026-10-08*) A free follow-up with no procedure: no draft — the visit is *No charge — free follow-up*; a follow-up with
  a 300 filling gets a draft with one 300 line; a follow-up whose only procedure is already on a plan invoice is *No
  charge — covered by plan*; a new consultation at a fee of 0 with no procedure is listed as *Not invoiced*.
- (*2026-10-08*) A follow-up fee set later: past free follow-ups stay *No charge*.
- (*2026-10-08*) Reopened, procedure cancelled, completed again: the draft that held only that procedure is cancelled
  (`invoice.nothing_to_bill`, no number used); one with a line added by hand is kept.

## Requirements *(mandatory)*

### Functional Requirements

**Services and categories**

- **FR-001**: Administrators MUST maintain services with code (unique per organisation, optional), names in English
  and Arabic, category, description, price, duration, dental kind, whether it is a medication (for the medication
  co-pay), whether it is VAT-exempt, and an active/inactive status (a fixed list, replacing today's free text).
  Consultation charges are not services: they come from the doctor's fees (FR-029).
- **FR-002**: Administrators MUST maintain service categories with names in English and Arabic and an order.
- **FR-003**: Inactive services MUST NOT be offered for new records; existing records keep their name and price.

**Invoices**

- **FR-004**: An authorised user MUST be able to create a draft invoice for a patient manually, from a completed
  visit, or from an accepted treatment plan (whole plan, one phase or chosen completed items).
- **FR-005**: A draft from a visit MUST contain one consultation line priced by the visit's fixed category and the
  visit doctor's fees (FR-029) — omitted when the fee is 0 — and one line per completed procedure with its recorded
  unit price, quantity, discount and tooth; cancelled procedures and items already invoiced MUST be left out.
- **FR-005a**: Completing a visit MUST create its draft invoice automatically in the same step (never blocking
  completion; a failure is logged and *Create invoice* stays available); reopening the visit MUST keep the draft and
  re-completing it MUST refresh the draft's lines from the visit while it is still a draft.
- **FR-005b** (*owner decision 2026-10-08*, MVP v1.17 §12 rule 27): a visit completed with **nothing billable** — a
  consultation fee of 0 and no completed procedure line with unit price × quantity above 0 once work billed elsewhere is
  left out (a priced line fully discounted is still billable) — MUST NOT get a draft; the completion response carries no
  invoice id. The visit MUST store a system reason: `covered_by_plan` when it had completed procedures all billed
  elsewhere, else `free_follow_up` for a follow-up; otherwise none (it is *Not invoiced*). Later fee changes MUST NOT
  change a stored reason.
- **FR-005c**: Re-completing a reopened visit MUST recompute: billable without a live invoice → create the draft and
  clear the reason; a live draft holding only the visit's own lines that would bill nothing → cancel it with the
  reason `invoice.nothing_to_bill` and store the reason as in FR-005b; a draft with hand-added lines → refresh and keep;
  an issued invoice → untouched. A waiver MUST stay while there is still nothing to bill.
- **FR-005d**: A completed visit's billing state MUST be derived as: live invoice → *invoiced*; else a reason → *no
  charge*; else *not invoiced*. *Create invoice* MUST still create a draft for a no-charge visit (the invoice then wins;
  cancelling it returns the visit to its reason). *Mark no charge* (Invoices Update) MUST waive a completed visit
  without a live invoice with a required note (3–500 characters).
- **FR-005e**: *Visits to invoice* (Invoices Read; a doctor their own visits) MUST list completed visits *not invoiced*
  (since billing was installed), *no charge* (by reason) and those whose draft has waited more than two days, with
  *Create invoice* and *Mark no charge* per row; the Today board MUST show the billing state of completed cards and
  MUST NOT offer *Create invoice* on a no-charge card.
- **FR-006**: A visit MUST have at most one invoice that is not cancelled; a second request MUST return the existing
  one.
- **FR-007**: Lines MUST be editable only while the invoice is a draft; issuing MUST assign the next number of the
  year per organisation (`INV-YYYY-00001`) with no gaps or duplicates.
- **FR-008**: Totals MUST follow §12 rules 1–4 per share: subtotal, discount, tax at the organisation's rate (default
  15 %), total, paid and balance, rounded to 2 decimals.
- **FR-008a**: When the organisation's citizen exemption is on (default on), patients whose nationality equals the
  clinic's country (the branch's country; MVP §12 rule 15) MUST be charged 0 % VAT; the invoice MUST state the
  exemption. A patient without a recorded nationality is charged VAT, with a warning on the draft.
- **FR-009**: Invoice status MUST follow the state machine: draft → issued → partially paid → paid; draft or issued
  (without payments) → cancelled with a reason; issued or partially paid → overdue when the due date passes with a
  balance; overdue → partially paid / paid on payment; paid → partially paid, issued or overdue after a refund;
  paid → refunded when all money was refunded and the balance was cleared by credit notes.
- **FR-010**: The coverage applied MUST be copied onto the invoice at preparation and MUST NOT change afterwards.

**Coverage split**

- **FR-011**: Cash coverage MUST bill the patient for everything; discount coverage MUST reduce each line by its
  percentage; insurance coverage MUST split each line into patient share (co-pay %, or medication co-pay % for
  medication lines) and insurer share.
- **FR-012**: If the card is expired on the visit day (or the invoice day for manual invoices), the invoice MUST be
  prepared as cash with a warning stating the expiry date.
- **FR-013**: The patient's balance MUST include only patient shares; insurer shares MUST be tracked as receivables
  of the insurance company.

**Payments, refunds, credit notes**

- **FR-014**: Users with payment rights MUST record payments (cash, card, bank transfer, other) against issued,
  partially paid or overdue invoices, never above the patient's outstanding share; each payment gets a number
  (`PAY-00001` sequence per organisation) and a printable bilingual receipt.
- **FR-015**: Users with refund rights MUST refund part or all of a payment with a reason, never above what remains
  refundable; the invoice's paid amount and status update.
- **FR-016**: An issued invoice with payments MUST NOT be cancelled; refunds come first.
- **FR-017**: Users with invoice update rights MUST be able to issue a credit note against an issued invoice, for a
  cancelled procedure or a stated reason, reducing the patient and insurer shares owed; credit notes have their own
  yearly number (`CN-YYYY-00001`).
- **FR-018**: Users with invoice update rights MUST record insurance company payments and allocate them to the
  company's invoices, never above each invoice's remaining insurer share.

**Balance and summaries**

- **FR-019**: The patient balance (billed, paid, outstanding patient share, insurer pending) MUST appear in the hub
  header, the pre-visit patient card and the hub Overview, and a *Billing* tab MUST list invoices, payments and
  credit notes with a printable statement.
- **FR-020**: Booking a patient with an outstanding balance MUST warn without blocking.
- **FR-021**: The treatment plan page MUST show billed, paid and remaining amounts; items invoiced through a plan MUST
  NOT be invoiced again through their visits, and vice versa.
- **FR-022**: *My income* MUST show a provider's billed and collected amounts for a period by day and by service;
  doctors see only their own; owners, admins and accountants may choose any provider.
- **FR-023**: Accountants MUST list overdue invoices and print a daily cash summary by method and receiver.
- **FR-024**: Overdue status MUST be applied automatically once the due date has passed with a balance.

**Places from 021**

- **FR-025**: *Open invoice* / *Create invoice* MUST appear in the visit's *Next steps* (shown right after
  completion), in the visit page's header for any completed visit, on the dashboard's *Done* cards and in the hub;
  *Record payment* in the hub and on *Done* cards; *My income* on the doctor's card — each only for users who may
  perform it.

**General**

- **FR-026**: Permissions MUST follow §20 (Services, Invoices, Payments rows) with the doctor's summary-only view;
  insurer receivables need invoice read/update; every billing write and print MUST be audited.
- **FR-027**: Invoices, receipts, credit notes and statements MUST print as bilingual PDFs (interface language) with
  the organisation's name, logo, tax number and the patient's file number.
- **FR-028**: Every string MUST exist in English and Arabic.

**Billing settings**

- **FR-029**: Each provider MUST be able to have a new-consultation fee and a follow-up fee; when unset, the clinic's
  defaults apply (default follow-up fee 0 — free).
- **FR-030**: The Owner and the Admin MUST be able to change the clinic defaults (new-consultation fee, follow-up fee,
  VAT rate, citizen exemption on/off, payment terms in days for due dates) and each provider's fees; changes apply to
  drafts prepared afterwards, never to issued invoices, and are audited.

### Key Entities

- **Service** (extended): code, names EN/AR, category, description, price, duration, dental kind, line kind
  (procedure / medication / other), VAT-exempt flag, status active/inactive.
- **Service category**: names EN/AR, order.
- **Invoice**: patient, branch, visit or plan link, number, dates, coverage snapshot (file type, company, percentages,
  expired flag), totals per share (patient, insurer), tax, status, cancellation reason.
- **Invoice item**: service, procedure or planned item link, description, quantity, unit price, discount, tooth,
  line kind (consultation, procedure, medication, other), patient share, insurer share, tax per share.
- **Payment**: invoice, patient, number, amount, method, date, reference, receiver; refunds linked to the payment
  they reverse.
- **Credit note**: invoice, number, reason, lines or amount, patient and insurer reductions.
- **Insurer payment** and **allocation**: company, amount, date, reference; allocations to invoices.
- **Billing settings** (organisation): default new-consultation fee, default follow-up fee (0), VAT rate (15 %),
  citizen exemption on/off, payment terms in days.
- **Provider fees**: per provider, new-consultation fee and follow-up fee (both optional, falling back to the
  defaults).

## Success Criteria *(mandatory)*

- **SC-001**: A receptionist invoices a completed visit and records a full payment in at most 4 clicks plus typing
  the amount.
- **SC-002**: 100 % of reference invoices (cash, discount, insurance, medication, expired card, rounding cases)
  produce the expected shares, VAT and totals to the cent.
- **SC-003**: No invoice number or payment number is duplicated or skipped under 20 concurrent issues.
- **SC-004**: The patient balance shown in the hub, pre-visit card and Billing tab is identical in 100 % of checks.
- **SC-005**: An invoice PDF is produced in under 5 seconds in both languages.
- **SC-006**: Every §21 billing edge case has an automated test.

## Assumptions

- Consultation charges are per doctor with clinic defaults; follow-ups are free unless a fee is set (clarified).
- VAT: the organisation's rate, citizens of the clinic's (branch's) country exempt when the exemption is on (clarified);
  services are taxable unless marked exempt.
- One currency per organisation; amounts in 2 decimals.
- Completing a visit creates its draft automatically; manual and plan invoices are created on demand (clarified).
- Insurance claims, approvals and e-invoicing integration are later work; the insurer share is a receivable recorded
  by hand.
- Doctor income counts invoices of the doctor's visits (consultation and procedures) by issue date and payments by
  payment date.
