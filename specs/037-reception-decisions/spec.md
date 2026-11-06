# Feature Specification: Reception Decisions — Front Desk From the Tester's Notes

**Feature Branch**: `037-reception-decisions`

**Created**: 2026-10-22

**Status**: Draft

**Input**: User description: "Reception decisions — the owner's answers D1–D6 (2026-10-22) to the tester's reception
notes (`docs/feedback/2026-10-22-reception-notes.md`); implements MVP v1.33 §12 Front-Desk Amendment rules 28–32, §7
rule 13 (v1.33), §8 rule 21, §9 rule 16 (v1.33), §15 attribution, §20 Invoices Discount (d) and the v1.33 note;
covers phases.md: 'Front desk from the tester's notes' (037). Scope: server + client. D4 check-in invoice and the
front-desk shortcuts; D5 returning patient (stories only); D2 discount grant and cap; D3 ID type required with
insurance, names as entered; D6 doctors' own plan invoices; D1 earlier visits folded. Owner rule: tasks keep a
separate Tests phase (written first, run red) and a separate build phase."

## Background

The owner's brother tested the reception and doctor flows on the development build and sent twenty notes
(N1–N20). The bugs and small changes were fixed on `bugfix/reception-notes`; six points needed the owner. On
2026-10-22 the owner accepted every recommendation: the clinic collects the consultation at reception before the
doctor sees the patient (the way the tester's clinic works), discounts become a grant the clinic switches per role,
identity documents are kept as entered with an ID type that insurance needs, doctors see the invoices of their own
treatment plans, and the visit page's earlier visits fold to two rows. A patient who returns the next day is booked
as a free follow-up.

## Clarifications

### Session 2026-10-22

- Q: Who is bound by the clinic's maximum discount? → A: every holder of the discount grant except the users who may
  change the billing settings (Owner and Admin by default) — they set the cap and give larger discounts themselves.
  *Auto-picked after checking point-of-sale practice: the cap belongs to the role, and a manager handles anything above
  it; inline manager approval (a PIN prompt) is not built.*
- Q: May the patient pay only part of the consultation at check-in? → A: yes — the payment dialog proposes the whole
  patient share and accepts less, as any payment (§12 rule 18); the card then shows *Part paid* and the rest is
  collected later from the card or the invoice. *Auto-picked: partial payments are already allowed and collecting
  while the patient is at the desk is the common practice; a clinic's hardship policy decides the rest.*
- Q: What does an insured patient pay at check-in? → A: their own share of the consultation (the copay of the
  coverage snapshot); the insurer's share stays on the invoice for the insurer as for any invoice (§12 rules 15–16,
  22). *Auto-picked: copay at the desk is the standard front-desk practice.*

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Collect the consultation when a booked patient arrives (Priority: P1)

A receptionist sees a booked patient arrive. On the patient's card in the waiting room they press *Check in and
pay*: the patient is checked in, the consultation fee of the visit (new consultation or follow-up, at the doctor's
fee) appears in the payment dialog, and one more click issues the invoice and records the payment. The card now
shows *Paid*, for the receptionist and for the doctor. When the doctor finishes the visit, the consultation is not
charged again; any procedures done go on the visit's own invoice as before.

**Why this priority**: the tester's clinic cannot work without it — today nothing can be paid before the doctor
completes the visit, so reception collected the fee on a hand-made invoice that belonged to no doctor and was charged
twice on completion (notes N13, N16, N18).

**Independent Test**: book a patient for today with a doctor whose new-consultation fee is 200; press *Check in and
pay* and pay cash → the card shows *Paid*; sign in as the doctor → the same card shows *Paid* and *My income* counts
200; start and complete the visit with no procedure → no second invoice; with one priced procedure → a completion
invoice with only the procedure.

**Acceptance Scenarios**:

1. **Given** a Scheduled or Confirmed appointment of today and a user who may create invoices and record payments,
   **When** the visit's consultation fee is above 0, **Then** the card offers *Check in* and *Check in and pay*.
2. **Given** *Check in and pay* is pressed, **When** the payment is recorded, **Then** the patient is checked in, an
   invoice of the appointment with one consultation line is issued with a number and paid, and the card shows
   *Paid*.
3. **Given** the payment dialog is closed without paying, **When** the card is looked at, **Then** the patient is
   checked in, the card shows *Draft* and offers *Take payment*.
4. **Given** a paid check-in invoice, **When** the doctor completes the visit with nothing else to bill, **Then** no
   new invoice is prepared, no no-charge reason is stored, and the visit's billing state is *invoiced* (paid).
5. **Given** a paid check-in invoice, **When** the doctor completes the visit with a priced procedure, **Then** a
   completion draft with that procedure and no consultation line is prepared.
6. **Given** a visit whose fee is 0 (a free follow-up), **When** the card is looked at, **Then** only *Check in* is
   offered, and asking for a check-in invoice answers that there is nothing to collect.
7. **Given** a doctor (summary view of invoices), **When** they look at their waiting room, **Then** each card with a
   check-in invoice shows its state (*Paid*, *Part paid*, *To pay* or *Draft*) and nothing more.

---

### User Story 2 — Walk-in patients in two clicks (Priority: P1)

A patient walks in without a booking. From the dashboard's waiting room the receptionist presses *Walk-in*, finds the
patient (or registers them with *Register and check in*), chooses the doctor, sees the fee and keeps *Take the
consultation fee now* ticked: the patient is booked into the doctor's next free slot today, checked in, and the
payment dialog opens.

> **Amended 2026-11-06 (DOC-02):** Superseded in part by MVP v1.37 (owner 2026-10-23, `docs/mvp-specification-v1.md` §8 rule 23) and 039: the walk-in is `POST /appointments/walk-in`, which books the clinic's current minute (no working-hours, holiday or free-slot check; the old free-slot search is gone) and checks the patient in at once, rule 22 deciding Checked-in or Awaiting payment (`server/src/modules/appointment/appointment.routes.ts:35-36`, `client/src/api/appointments.ts:227-228`).

**Why this priority**: the tester asked to make walk-in attendance work first (N14) and to register and open a
consultation in one go (N13); today the walk-in check-in is reachable only from the patient's page.

**Independent Test**: on the dashboard press *Walk-in*, pick a patient and a doctor, keep *Take the consultation fee
now*, confirm → the card appears under *Waiting* and the payment dialog shows the fee; register a new patient with
*Register and check in* → the walk-in dialog opens for that patient.

**Acceptance Scenarios**:

1. **Given** the clinic dashboard and a user who may book appointments, **When** the waiting room is shown for today,
   **Then** its header offers *Walk-in*.
2. **Given** the walk-in dialog with a doctor chosen, **When** the fee for the visit is above 0 and the user may
   create invoices and record payments, **Then** the fee is shown and *Take the consultation fee now* is ticked.
3. **Given** *Take the consultation fee now* is ticked, **When** the walk-in is confirmed, **Then** the patient is
   checked in and the payment dialog opens on the check-in invoice.
4. **Given** the registration page, **When** the user may book appointments, **Then** *Register and check in* sits
   beside *Register and book* and, after saving, opens the walk-in dialog for the new patient.
5. **Given** several doctors, **When** the walk-in dialog opens, **Then** no doctor is chosen for the user (as fixed
   on the reception branch).

---

### User Story 3 — A doctor's figures add up (Priority: P2)

A doctor opens *Invoices* and *My income*. Every invoice that counts in their income is in their list: the invoices
of their visits, of their treatment plans and the check-in invoices of their appointments — as a summary, without
payment details.

**Why this priority**: the tester saw income 0 and an empty invoice list (N16); with check-in invoices the doctor's
money moves to invoices without a visit, so attribution and the doctor's list must follow.

**Independent Test**: as the doctor of a paid check-in invoice and of a treatment plan with a plan invoice, open
*Invoices* → both are listed with the doctor's name; open one → totals and status, no payment rows; *My income*
counts both.

**Acceptance Scenarios**:

1. **Given** a check-in invoice of a doctor's appointment, **When** income and revenue are computed, **Then** it is
   attributed to that doctor (after the visit's provider and the plan's provider).
2. **Given** a doctor with a plan invoice of their own plan, **When** they list invoices, **Then** it is listed; its
   detail shows no payment or credit-note rows.
3. **Given** another doctor's plan invoice, **When** the doctor lists or opens it, **Then** it is not listed and
   opening it is refused.
4. **Given** the Invoices list, **When** a check-in invoice is shown, **Then** its doctor column names the
   appointment's doctor.

---

### User Story 4 — Discounts the clinic controls (Priority: P2)

The owner decides who may give a discount. By default the owner, admin and accountant may; a receptionist may only
if their role is granted *Discount* in *Roles*. The owner can also set a maximum discount per invoice.

**Why this priority**: the tester asked for a reception discount at payment behind an on/off permission (N9).

**Independent Test**: as a receptionist without the grant, open the payment dialog on a draft → no discount field;
send a discount anyway → refused; grant *Invoices — Discount* to the receptionist role → the field appears; set the
maximum to 10 % → a 15 % discount is refused, 10 % is accepted.

**Acceptance Scenarios**:

1. **Given** a user without the discount grant, **When** they set an invoice-level or a line discount on a draft,
   **Then** the request is refused and nothing changes.
2. **Given** a user with the grant, **When** the discount is within the maximum (or no maximum is set), **Then** it
   is saved and the totals follow.
3. **Given** a maximum discount, **When** a discount above it is set, **Then** it is refused with a message naming
   the maximum.
4. **Given** lines copied from the visit's procedures, **When** the draft is prepared, **Then** they keep the
   discount the doctor recorded, with or without the grant.
5. **Given** an existing clinic, **When** the feature is installed, **Then** its Owner, Admin and Accountant roles
   hold the new grant and its Receptionist role does not.

---

### User Story 5 — Identity as on the documents (Priority: P3)

The receptionist registers a patient with the Arabic name as on the national ID, the English name as on the passport,
the ID number and its type (national ID, Iqama, passport or border number). Names are never translated. When an
insurance coverage is recorded, the ID number and type are required — and can be filled in the coverage dialog
itself.

**Why this priority**: insurers match the document's spelling and number; the tester asked whether to translate names
and noted the ID is needed later for insurance (N12).

**Independent Test**: register a patient with Arabic and English names, ID number and type *Iqama* → the profile
shows the reader's language; record an insurance coverage for a patient without an ID → the dialog asks for it and
saving stores both the coverage and the ID; a cash or discount coverage saves without an ID.

**Acceptance Scenarios**:

1. **Given** the registration and edit forms, **When** they are shown, **Then** they carry the Arabic first, middle
   and last names, the ID number and the ID type, all optional.
2. **Given** a patient without an ID number or type, **When** an insurance coverage is saved without them, **Then**
   it is refused with a message asking for the ID.
3. **Given** the coverage dialog for insurance, **When** the patient has no ID, **Then** the dialog shows the ID
   fields and saving stores the coverage and the patient's ID together.
4. **Given** a cash or discount coverage, **When** it is saved, **Then** no ID is required.

---

### User Story 6 — A shorter visit page (Priority: P3)

The doctor opens a visit: the earlier visits show the two most recent rows and *Show more* for the rest (up to five).

**Why this priority**: the tester found the visit page crowded (N3, N5, N15); the owner kept all eight section
buttons and folded the earlier visits.

**Independent Test**: open a visit of a patient with four earlier visits → two rows and *Show more*; press it → four
rows.

**Acceptance Scenarios**:

1. **Given** a patient with more than two earlier visits, **When** the visit page opens, **Then** two rows and *Show
   more* are shown.
2. **Given** *Show more* is pressed, **When** the list is shown, **Then** up to five earlier visits are listed.
3. **Given** two or fewer earlier visits, **When** the page opens, **Then** no *Show more* is shown.

---

### Edge Cases

- **Returning the next day (D5)**: a patient who paid yesterday and left is found with the waiting room's day picker
  and booked today as a follow-up; the follow-up fee (0 by default) means *Check in and pay* is not offered and
  nothing is charged twice.
- **Cancelled or no-show after paying**: the paid check-in invoice stays; the money goes back only through a refund
  and a credit note by a role allowed to (never reception by default).
- **Check-in invoice already exists**: asking again returns the live one (no second invoice); a cancelled one does not
  count.
- **Visit already invoiced with the consultation** (completed and invoiced before the check-in invoice is asked for):
  refused, nothing is created.
- **Fee changes between check-in and the visit**: the issued check-in invoice stands; completion still leaves the
  consultation out.
- **Check-in invoice still a draft at completion**: completion still leaves the consultation out (it is on the check-in
  draft); the card offers *Take payment*.
- **Fee is 0**: no *Check in and pay*; the walk-in dialog shows no fee and no *Take the consultation fee now*.
- **User may book but not invoice or take payments**: *Check in* only; the walk-in check-in works without payment.
- **Discount on a draft whose discount is unchanged**: saving other header fields without the grant is allowed; only a
  changed discount needs the grant.
- **Maximum discount and a fixed discount**: compared with the patient share before discount; a fixed amount above that
  share's maximum percentage is refused.
- **Insurance coverage where the patient already has an ID and type**: nothing extra is asked.
- **Insured patient at check-in**: pays the copay of the consultation; the insurer's share is collected from the
  insurer later as for any invoice.
- **Part payment at check-in**: the card shows *Part paid* and keeps *Take payment* until the patient share is paid.
- **Owner or Admin above the maximum discount**: allowed (they set the cap).
- **Older invoices**: invoices made before this feature have no appointment; attribution and lists behave as before for
  them.
- **Another day in the waiting room** (read-only, from the reception branch): no *Check in and pay* and no *Walk-in*.

## Requirements *(mandatory)*

### Functional Requirements

**Check-in invoice (D4)**

- **FR-001**: The system MUST let a user who may create invoices prepare, for an appointment dated today that is
  Scheduled, Confirmed, Checked-in or In-progress, its **check-in invoice**: linked to the appointment, with the
  coverage of the appointment's day and one consultation line at the fee of the visit category (the doctor's fee, else
  the clinic's default) — or return its live one.
- **FR-002**: The check-in invoice MUST be refused when the fee is 0 (nothing to collect) and when the appointment's
  visit already has a live invoice holding a consultation line; an appointment MUST have at most one live check-in
  invoice.
- **FR-003**: A check-in invoice MUST behave as any invoice afterwards: edited while a draft, issued with the next
  number, paid, cancelled and credited under the existing rules and grants.
- **FR-004**: When a visit's appointment has a live check-in invoice, the visit's own invoice lines MUST leave out the
  consultation (on completion, on a refresh and when an invoice is asked for the visit); procedures are billed as
  before.
- **FR-005**: For a visit's billing state and for *Visits to invoice*, a live check-in invoice of its appointment MUST
  count as the visit's live invoice: no draft and no no-charge reason when nothing else is billable; never listed as
  not invoiced.
- **FR-006**: A today card MUST offer *Check in and pay* (check-in, check-in invoice, payment dialog) when the
  appointment is Scheduled or Confirmed, the visit's fee is above 0 and the user may check in, create invoices and
  record payments; the dialog proposes the patient's whole share (the copay for an insured patient) and accepts
  less; a card whose check-in invoice is a draft or still has a patient balance MUST offer *Take payment*.
- **FR-007**: A today card whose appointment has a live check-in invoice MUST show its state — *Paid*, *Part paid*,
  *To pay* or *Draft* — to every user who may read invoices, doctors included (state only for the summary view).
- **FR-008**: The walk-in check-in MUST show the fee of the visit category for the chosen doctor and, when it is above
  0 and the user may create invoices and record payments, offer *Take the consultation fee now* (ticked by default),
  which opens the payment dialog on the check-in invoice after the check-in.
  > **Amended 2026-11-06 (DOC-02):** Superseded in part by MVP v1.37 (owner 2026-10-23, `docs/mvp-specification-v1.md` §8 rule 23) and 039: the walk-in is `POST /appointments/walk-in`, which books the clinic's current minute (no working-hours, holiday or free-slot check; the old free-slot search is gone) and checks the patient in at once, rule 22 deciding Checked-in or Awaiting payment (`server/src/modules/appointment/appointment.routes.ts:35-36`, `client/src/api/appointments.ts:227-228`).
- **FR-009**: The clinic dashboard's waiting room MUST offer *Walk-in* (find a patient, then the walk-in dialog) to
  users who may book appointments, on today only; registration MUST offer *Register and check in* beside *Register and
  book* to the same users.

**Attribution and doctors' invoices (D4, D6)**

- **FR-010**: An invoice MUST be attributed to its visit's doctor, else its treatment plan's doctor, else its
  appointment's doctor; income, revenue reports and the invoice lists' doctor column MUST follow it.
- **FR-011**: A doctor with the summary view of invoices MUST see, in the list, the detail and the patient
  outstanding, the invoices of their own visits, treatment plans and appointments — without payment or credit-note
  rows — and no one else's.

**Discount grant (D2)**

- **FR-012**: The system MUST have a new grant *Invoices — Discount*, held by default by Owner, Admin and Accountant,
  not by Receptionist, Doctor or Assistant, and switchable per role; existing clinics MUST receive the default grants
  on installation.
- **FR-013**: Setting or changing an invoice-level discount or a line discount on a draft MUST require the grant;
  lines copied from the visit's procedures MUST keep their recorded discount.
- **FR-014**: The billing settings MUST offer an optional maximum discount percentage; an invoice-level discount above
  it (compared with the patient share before discount) MUST be refused with a message naming the maximum, except for
  users who may change the billing settings (Owner and Admin by default).
- **FR-015**: The payment dialog MUST show a discount field on a draft only to holders of the grant.

**Identity (D3)**

- **FR-016**: A patient MUST have an optional ID type (national ID, Iqama, passport, border number) beside the ID
  number; the registration and edit forms MUST carry the Arabic names, the ID number and its type; names MUST never be
  translated or transliterated.
- **FR-017**: Recording an insurance coverage MUST require the patient's ID number and type; the coverage request MAY
  carry them, in which case they are saved on the patient in the same step and recorded in the patient's history.

**Visit page (D1)**

- **FR-018**: The visit page's earlier visits MUST show the two most recent rows and *Show more* for up to five.

**Everywhere**

- **FR-019**: Every new text MUST exist in Arabic and English; every new control MUST come from the design system; every
  change MUST be recorded in the audit log as the existing writes are.

### Key Entities

- **Check-in invoice**: an invoice linked to an appointment (not to a visit) holding the consultation; at most one live
  per appointment; attributed to the appointment's doctor.
- **Invoice — Discount grant**: a new permission (resource Invoices, action Discount) with default holders and the
  usual per-role switch.
- **Maximum discount**: an optional clinic billing setting, a percentage from 0 to 100.
- **Patient ID type**: national ID, Iqama, passport or border number; optional beside the ID number.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A booked patient is checked in and their consultation paid in at most 3 clicks from the waiting-room card
  (*Check in and pay*, choose the method if not cash, *Pay*).
- **SC-002**: A walk-in patient is found, checked in and paid in at most 5 interactions from the dashboard (*Walk-in*,
  search and pick, doctor, confirm, *Pay*).
- **SC-003**: 0 visits are charged the consultation twice when it was paid at check-in (checked on completion, on a
  refresh and on a visit invoice asked for by hand).
- **SC-004**: 100 % of the money a doctor's *My income* counts is on invoices the doctor can list.
- **SC-005**: A user without the discount grant cannot change any discount (0 accepted requests in tests); existing
  clinics' receptionist roles hold the grant 0 times after installation.
- **SC-006**: 100 % of insurance coverages recorded after installation carry the patient's ID number and type.
- **SC-007**: The visit page shows at most 2 earlier-visit rows until *Show more* is pressed.

## Assumptions

- **No e-invoice side effect** on clinic invoices today (the e-invoicing chain is used only by subscription invoices),
  so issuing a check-in invoice at reception needs no extra step.
- **Check-in invoices are for today**: the waiting room's other days stay read-only; a check-in invoice for a future
  appointment (a deposit) is out of scope (D4 option C was not chosen).
- **The visit category** is the one the system already computes for the appointment's doctor and day (fixed once the
  visit starts); the fee follows §12 rule 14.
- **Existing clinics** get the new grant through a data step, as earlier grants did; a receptionist who discounted
  drafts before loses that until the clinic grants it (the owner's decision B).
- **Patient import** keeps its `national_id` column; an ID type column for imports is not added in this feature.
- **One test runner at a time** on this machine; server tests run on a database of their own.
