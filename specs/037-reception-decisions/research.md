# Research: Reception Decisions (037)

## R1 — Where the consultation paid at check-in lives

- **Decision**: a **check-in invoice** keyed by `invoices.appointment_id` (partial unique index: one non-cancelled
  invoice per appointment), with no `encounter_id`. Completion keeps using `encounter_id` for the procedures.
- **Rationale**: the visit does not exist at check-in; linking by appointment keeps the existing
  `invoices_encounter_live_key` index and every encounter-keyed path intact, and the visit finds its check-in invoice
  through `encounters.appointment_id`. Every visit started from the Today board has an appointment (§9 rule 1 v1.16:
  even a visit without one gets a walk-in appointment).
- **Alternatives**: relax "one live invoice per visit" to "consultation invoice + procedures invoice" on
  `encounter_id` (rejected — two rows per key needs a kind column and changes every lookup); a deposit on account
  (D4 option C, not chosen by the owner); linking the check-in invoice to the encounter when the visit starts (rejected
  — collides with the unique index the completion draft needs).

## R2 — Completion and billing state after a check-in invoice

- **Decision**: `encounterLines` skips the consultation line when the encounter's appointment has a live check-in
  invoice; `targetReason` returns none in that case; the completion response, the board's `invoice` and
  `billing_state`, and *Visits to invoice* treat the check-in invoice as the visit's live invoice when the visit has no
  live invoice of its own.
- **Rationale**: one rule ("the check-in invoice bills the consultation") answers every path — first completion,
  re-completion (`redoDraft`), refresh, `POST /encounters/:id/invoice` — without a reason that would mislabel a paid
  visit as *No charge*.

## R3 — The visit category and fee outside the visit

- **Decision**: the fee is `consultationFee` (`shared/billing-math.ts`, rule 14) for the category the board already
  computes (`encounter.visit-category.ts`: the visit's fixed category, else the rule's answer for the day).
  `boardCategories` is exported so billing's card field `consultation_fee` reuses the board's one lookup;
  `GET /appointments/visit-category` adds `consultation_fee` for the walk-in dialog; `invoiceForAppointment` calls the
  same `visitCategoryOf`.
- **Rationale**: one source of the category; the encounter module still imports nothing from billing (billing imports
  the visit-category file, as it does for other encounter reads).

## R4 — The front-desk flows on the client

- **Decision**: compose existing pieces — *Check in and pay* = `POST /appointments/:id/check-in` → `POST
  /appointments/:id/invoice` → `PaymentDialog` (which already issues a draft and records the payment); the walk-in
  dialog runs the same after its check-in when *Take the consultation fee now* is ticked; *Walk-in* on the waiting
  room opens the walk-in dialog with a patient picker step; *Register and check in* saves and opens the patient's page
  with the walk-in dialog (`?walk_in=1`).
- **Rationale**: no new payment UI, two to three clicks (SC-001, SC-002), and a closed dialog leaves a consistent
  state (checked in, draft check-in invoice, *Take payment* on the card).
- **Alternatives**: a server endpoint that checks in, invoices, issues and pays in one call (rejected — duplicates the
  payment rules and skips the review step the payment dialog shows).

## R5 — Discount grant and cap

- **Decision**: permission `invoices:discount` (catalogue row Owner ✓ Admin ✓ Doctor ✗ Assistant ✗ Receptionist ✗
  Accountant ✓; module as `invoices:*`); the service checks it when a request **changes** the invoice discount or sets
  a line discount different from the stored one (403 `errors.forbidden`); lines copied from procedures are written by
  the system and untouched. `organizations.max_discount_pct` (nullable Decimal(5,2)) caps the invoice-level discount
  against the patient share before discount (Σ line `patient_share`) for every user without `services:write`
  (422 `invoice.discount_over_max` with `{ max }`). Existing clinics: a data step inserts the permission and grants it
  to their system Owner, Admin and Accountant roles (`ON CONFLICT DO NOTHING`, as `20261020110000`).
- **Rationale**: point-of-sale practice keeps the cap on the role and lets a manager go above it (clarification); a
  service check (not a route guard) because the same `PUT /invoices/:id` also edits due date and notes.

## R6 — ID type and insurance

- **Decision**: enum `NationalIdType` (`national_id`, `iqama`, `passport`, `border_number`) and `patients.national_id_type`
  (nullable); patient validators accept it; `PUT /patients/:id/coverage` for `insurance` refuses (422
  `coverage.id_required`, fields `national_id` / `national_id_type`) when the patient lacks either and the request does
  not carry them; when carried, they are written on the patient in the coverage transaction and audited as a patient
  update by the coverage service. The patient form gains the Arabic names (already in the API), the ID number and the
  type.
- **Rationale**: insurers and e-invoices match the document; asking in the coverage dialog keeps it one step.

## R7 — Doctors' invoices (D6)

- **Decision**: the summary scope's filter becomes `attributedTo(actor.id)` (encounter → plan → appointment) in the
  list, outstanding and detail; `planInvoices` returns the plan's invoices to a doctor when the plan is theirs (summary
  rows). The list's `provider_id` filter follows attribution too.
- **Rationale**: the list then explains *My income* (SC-004), and the two use the same predicate.

## R8 — Earlier visits

- **Decision**: `PatientVisitHistory` shows 2 rows and a ghost *Show more (N)* button that reveals up to 5 (the fetch
  is unchanged).
