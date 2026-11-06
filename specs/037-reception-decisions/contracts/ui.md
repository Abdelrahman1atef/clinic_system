# UI contract (037)

## Today card (`TodayCard.tsx`)

- **Check in** (unchanged) and **Check in and pay** (primary) on a Scheduled/Confirmed card of today when
  `consultation_fee > 0` and the user can `appointments:update`, `invoices:create`, `payments:create`. Pressing it:
  check-in → `POST /appointments/:id/invoice` → `PaymentDialog` on the draft (review, issue, pay; amount = patient
  balance, editable down). Busy state on the button; errors as toasts; the board refreshes after each step.
- **Chip** (any Invoices Read holder) when `checkin_invoice`: *Paid* (success), *Part paid* (warning), *To pay*
  (issued/overdue, nothing paid — warning), *Draft* (neutral).
- **Take payment** when `checkin_invoice` is a draft or has `patient_balance > 0` and the user can create payments
  (draft also needs Invoices Create) → `PaymentDialog`.
- Read-only days (another day of the waiting room): no *Check in and pay*, no *Take payment*.

## Walk-in dialog (`WalkInCheckInDialog.tsx`)

- Optional patient step: without a `patient` prop it starts with the kit `PatientPicker`.
- After a doctor is chosen: *Consultation fee: {amount}* (from `GET /appointments/visit-category`), and the kit
  `Checkbox` *Take the consultation fee now* (ticked) when the fee > 0 and the user may invoice and take payments.
- Confirm → book + check in (unchanged) → when ticked: `POST /appointments/:id/invoice` → close → `PaymentDialog`.

> **Amended 2026-11-06 (DOC-02):** Superseded in part by MVP v1.37 (owner 2026-10-23, `docs/mvp-specification-v1.md` §8 rule 23) and 039: the walk-in is `POST /appointments/walk-in`, which books the clinic's current minute (no working-hours, holiday or free-slot check; the old free-slot search is gone) and checks the patient in at once, rule 22 deciding Checked-in or Awaiting payment (`server/src/modules/appointment/appointment.routes.ts:35-36`, `client/src/api/appointments.ts:227-228`).

## Waiting room (`WaitingList.tsx`)

- Header: *Walk-in* (`UserPlus` icon, secondary, small) on today only for `appointments:create` → walk-in dialog with
  the patient step.

## Registration (`AddPatient.tsx`)

- *Register and check in* beside *Register and book* (`appointments:create`) → save → `/patients/:id?walk_in=1`; the
  patient page opens the walk-in dialog once and drops the parameter.

## Payment dialog (`PaymentDialog.tsx`)

- On a draft, holders of `invoices:discount` see *Discount* (type: amount / percent, value); applying it saves the
  draft (`PUT /invoices/:id`) before issue; a refused discount shows the server's message under the field.

## Invoice page and line dialog

- The invoice-level discount controls and the line *Discount* field are shown only to holders of `invoices:discount`.

## Billing settings (`AdminBillingSettings.tsx`)

- *Maximum discount per invoice (%)* — optional number 0–100, empty = no cap.

## Patient form (`PatientForm.tsx`)

- New fields: *First name (Arabic)*, *Middle name (Arabic)*, *Last name (Arabic)*, *ID number*, *ID type* (Select:
  National ID / Iqama / Passport / Border number). All optional; hint: "As written on the document — names are never
  translated."

## Coverage dialog (`CoverageDialog.tsx`)

- *Insurance* chosen and the patient has no ID number or type → *ID number* and *ID type* fields (required) appear;
  saved with the coverage.

## Visit page (`PatientVisitHistory.tsx`)

- Two rows; *Show more (N)* ghost button reveals up to five; hidden when ≤ 2.
