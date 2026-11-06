# Feature Specification: Payment Before the Waiting Room

**Feature Branch**: `039-payment-before-waiting-room`

**Created**: 2026-10-23

**Status**: Draft

**Input**: User description: "There is a story missed: the patient must pay the money before he is recorded in the waiting
room — add this state." Implements MVP v1.35 §8 rule 22 (*Payment before the waiting room*), the state machine and
Valid Transitions with **Awaiting payment**, `POST /appointments/:id/admit-unpaid`, §8 rule 18 (Today groups), §12
*v1.35* amendment (Organization `checkin_payment_required`, `checkin_payment_rule`; rule 33; rule 28's billable statuses),
§15 status lists, §18 state machine summary, §20 note (admit-unpaid = Appointments Update); covers phases.md: Phase 6
*Payment before the waiting room (039)*. Scope: server + client. Owner rule: tasks keep a separate Tests phase (written
first, run red) and a separate build phase.

## Background

Feature 037 let reception collect the consultation at check-in (*Check in and pay*), but nothing made it a condition: a
patient pressed through *Check in* sat in *Waiting* unpaid, and the doctor saw them before anyone took the money. The owner
asked for the missing state — in clinics like the tester's the patient pays at the desk first and only then waits for the
doctor.

## Clarifications

### Session 2026-10-23 (owner decisions)

- Q: Which clinics require payment before the waiting room? → A: a clinic setting, **on by default** for every clinic
  (existing ones too), switched in *Billing settings* by who may change them (Services Write — Owner and Admin).
- Q: How much must be paid? → A: the owner chooses in *Billing settings*: **the full patient share** (default) or **any
  payment**.
- Q: Is there an exception? → A: anyone at the desk who may update appointments can **let the patient in without
  payment**, with a **required reason**; the step is audited.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — The patient pays before waiting for the doctor (Priority: P1)

The receptionist checks in a booked patient whose consultation fee is above 0. The card does not go to *Waiting*: it shows
under **At the desk — awaiting payment** with *Take payment*. The receptionist takes the payment in the payment dialog;
once the patient's share is paid the card moves to *Waiting* by itself and the doctor can start the visit. *Check in and
pay* does the same in one flow.

**Why this priority**: it is the owner's request — the clinic's money is collected before the doctor's time is spent.

**Independent Test**: with a doctor's new-consultation fee of 200 and the setting on, press *Check in* on a scheduled card
→ the card is under *At the desk — awaiting payment*; *Take payment* → *Issue and save payment* → the card is under
*Waiting*; the doctor's *Start visit* works.

**Acceptance Scenarios**:

1. **Given** the setting on and a fee above 0, **When** a Scheduled or Confirmed appointment of today is checked in,
   **Then** it becomes **Awaiting payment** with the arrival time as its check-in time, and the answer says so.
2. **Given** the setting off, or a fee of 0, or a check-in invoice already paid per the rule, **When** the patient is checked
   in, **Then** the appointment becomes Checked-in as before.
3. **Given** an Awaiting-payment appointment and the rule *full patient share*, **When** a part of the share is paid,
   **Then** it stays Awaiting payment; **When** the rest is paid, **Then** it becomes Checked-in.
4. **Given** the rule *any payment*, **When** any amount is paid, **Then** it becomes Checked-in.
5. **Given** a check-in invoice whose patient share is 0 (copay 0 % or a 100 % discount), **When** it is issued, **Then**
   the appointment becomes Checked-in.
6. **Given** an Awaiting-payment appointment, **When** the doctor tries to start the visit, **Then** it is refused (only
   Checked-in and In-progress appointments open a visit).
7. **Given** a user without Invoices Create, **When** they check a patient in, **Then** the patient waits at the desk for a
   colleague to take the payment (or to let them in).

---

### User Story 2 — The owner decides the rule (Priority: P1)

The owner opens *Billing settings*: *Payment before the waiting room* is on; *Amount due* is *Full patient share*. They may
switch it off or choose *Any payment*.

**Why this priority**: the owner's decisions 1 and 2 — the rule belongs to the clinic.

**Independent Test**: as the owner, switch the setting off and save → the next check-in goes straight to *Waiting*; switch it
on with *Any payment* → a part payment admits the patient.

**Acceptance Scenarios**:

1. **Given** any clinic after installation, **When** the billing settings are read, **Then** `checkin_payment_required` is
   true and `checkin_payment_rule` is `full_share`.
2. **Given** Services Write, **When** the two fields are saved, **Then** they are stored and the change is in the audit log;
   an unknown rule is refused (422).
3. **Given** the page, **When** the switch is off, **Then** the *Amount due* choice is hidden.

---

### User Story 3 — Let a patient in without payment (Priority: P2)

A patient cannot pay now (a known patient, a card machine down). The receptionist presses *Let in without payment*, types the
reason and confirms: the patient is under *Waiting* and the reason is kept on the appointment and in the audit log.

**Why this priority**: owner decision 3 — the desk needs a way past the rule, never a silent one.

**Independent Test**: on an awaiting-payment card press *Let in without payment* → *Let in* is disabled until a reason is
typed → confirm → the card is under *Waiting*; the audit log shows the appointment update with the reason.

**Acceptance Scenarios**:

1. **Given** an Awaiting-payment appointment and Appointments Update, **When** a reason (3–300 characters) is given,
   **Then** the appointment becomes Checked-in and stores the reason.
2. **Given** no reason, **When** the request is sent, **Then** it is refused (400) and nothing changes.
3. **Given** an appointment in any other status, **When** it is let in, **Then** it is refused (409).
4. **Given** a user without Appointments Update, **When** they let a patient in, **Then** it is refused (403).

---

### Edge Cases

- **Payment taken before check-in** (the check-in invoice prepared and paid while the appointment was Scheduled): the check-in
  sees the rule satisfied and goes straight to Checked-in.
- **Check-in invoice cancelled** while awaiting: the appointment stays Awaiting payment; *Take payment* prepares a new one.
- **The payment dialog closed without paying**: the patient stays Awaiting payment; the card keeps *Take payment*.
- **Insured patient**: *full patient share* means the copay (and its tax); the insurer's share never holds the patient at the
  desk — an invoice the insurer still owes stays *Part paid* and the patient is admitted.
- **Refund of the payment afterwards**: the patient is already Checked-in; the appointment is not moved back.
- **Setting switched off while patients wait**: they stay Awaiting payment until paid or let in; *Check in* is not offered on
  their cards (the API admits them on a check-in only when no payment is due any more).
- **Another day's appointment checked in** (records caught up later): no payment is due — the check-in invoice is for today only.
- **A doctor's walk-in visit** (started without an appointment, §9 rule 1): the appointment is created In-progress — no
  check-in, no payment step.
  > **Amended 2026-11-06 (DOC-02):** changed by MVP v1.37 §8 rule 23 (owner 2026-10-23): while rule 22 makes the consultation due, `POST /encounters` without an appointment is refused with 409 `encounter.walk_in_payment_required` and the doctor uses *Walk-in check-in* instead (`server/src/modules/encounter/encounter.service.ts:295-300`, `server/src/shared/checkin-payment.ts:55`, `server/src/modules/invoice/invoice.hooks.ts:141`).
- **No-show or cancel while awaiting**: allowed as from Checked-in; a draft or paid check-in invoice stays as 037 left it.
- **Two desks at once** (one pays, one lets in): the second move finds the appointment no longer Awaiting payment and
  changes nothing (the payment itself is never refused because of it).
- **Reminders, segments, marketing**: unchanged — they look at Scheduled and Confirmed only.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The appointment state machine MUST gain **Awaiting payment** between Confirmed and Checked-in: Scheduled →
  Awaiting payment, Confirmed → Awaiting payment, Awaiting payment → Checked-in | Cancelled | No-show. An Awaiting-payment
  appointment keeps its slot (conflicts) and never opens a visit.
- **FR-002**: The organisation MUST have `checkin_payment_required` (default true) and `checkin_payment_rule`
  (`full_share` default, or `any_amount`), read and changed with the billing settings (Services Write), audited.
- **FR-003**: `POST /appointments/:id/check-in` MUST move a Scheduled or Confirmed appointment of today to Awaiting payment
  when the setting is on, the consultation fee of its visit category (§12 rule 14 — the provider's fee, else the clinic
  default) is above 0 and its live check-in invoice does not satisfy the rule; otherwise to Checked-in.
- **FR-004**: The rule is satisfied when the check-in invoice is issued and — `full_share` — its patient balance is 0 or
  less, or — `any_amount` — a patient payment stands (paid minus refunded above 0) or its patient balance is 0 or less.
  The invoice status *paid* is never required (an insurer's share may still be open).
- **FR-005**: When money moves on, or a zero patient share issues, a check-in invoice whose appointment is Awaiting payment
  and the rule is satisfied, the appointment MUST become Checked-in (check-in time kept), audited as an appointment update
  naming the invoice; a payment never fails because of this step.
- **FR-006**: `POST /appointments/:id/admit-unpaid` (Appointments Update) MUST move an Awaiting-payment appointment to
  Checked-in with a required reason (3–300 characters) stored as `unpaid_admission_reason`; other statuses 409; audited.
- **FR-007**: The Today board MUST show the group **At the desk — awaiting payment** between *Not arrived* and *Waiting*, with
  the time since arrival; its cards offer *Take payment* (Invoices Create and Payments Create), *Let in without payment*
  (Appointments Update) and *No-show*; *Check in and pay* and the walk-in check-in MUST end in the payment dialog when payment
  is due (the walk-in's *Take the consultation fee now* is then not optional).
- **FR-008**: The appointment dialog MUST show the new status and, on an Awaiting-payment appointment, *Take payment* and
  *Let in without payment*; the calendar, the patient hub, the Appointments page counts and the reports MUST name and count
  the new status; the dashboard statistics and *Today at a glance* MUST count it so the day still adds up.
- **FR-009**: The check-in invoice (§12 rule 28), the desk intake (§9), the booked-pair and coverage-bell lists and the
  hub's upcoming appointments MUST treat Awaiting payment like Checked-in.
- **FR-010**: Every new text MUST exist in Arabic and English; every new control MUST come from the design system.

### Key Entities

- **Appointment status `awaiting_payment`**: the patient arrived and waits at the desk to pay.
- **Organization.checkin_payment_required / checkin_payment_rule**: the clinic's rule (default on, full patient share).
- **Appointment.unpaid_admission_reason**: why the desk let the patient in without payment (null otherwise).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With the setting on and a fee above 0, 0 patients reach *Waiting* unpaid without a recorded reason (tests).
- **SC-002**: A booked patient is checked in and paid in at most 3 clicks from the card (*Check in and pay*, *Issue and save
  payment*, *Close*), and the card is under *Waiting* at the next board refresh without a further click.
- **SC-003**: Letting a patient in without payment takes 3 interactions (*Let in without payment*, type the reason, *Let in*)
  and always leaves the reason in the audit log.
- **SC-004**: Every appointment status list (board, stats, reports, CSV, calendar, hub) names Awaiting payment in both
  languages; the day's figures still add up to the total.

## Assumptions

- The fee and the visit category are the ones 037 uses for the check-in invoice; nothing else (procedures, plans) is due at
  the desk.
- The appointment module stays unaware of invoices: billing answers the check-in question through a registered seam
  (`shared/checkin-payment.ts`), as it already fills the Today board's money fields.
- A command-line tool that loads no billing hooks (the demo clinic) checks patients in as before.
- One test runner at a time on this machine; server tests run on a database of their own.
