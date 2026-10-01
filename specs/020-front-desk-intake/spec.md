# Feature Specification: Front-Desk Intake

**Feature Branch**: `020-front-desk-intake`

**Created**: 2026-09-30

**Status**: Draft

**Input**: User description: "Front-desk intake — implements MVP Spec §7 Module 3 (Patient) and §9 Module 5 (Encounter) with a new v1.15 amendment; covers phases.md Phase 6 "UI/UX polish" (front-desk workflow, from the owner's receptionist duties list of 2026-09-30). (1) Visit intake: a per-visit VisitIntake record (blood pressure systolic/diastolic, pulse, temperature, weight, height, optional notes) recorded before the doctor sees the patient; BMI computed, not stored; visible on the visit page (a new "Intake" area in the Complaint step) and in the visit summary. Who records it: the receptionist and the assistant (new permission encounters:record_intake, granted to receptionist, assistant, doctor, admin, owner) on a visit that is in progress or checked-in; the receptionist sees ONLY the intake area of a visit (no other clinical content, no visit list beyond today's checked-in patients). Since the receptionist cannot open visits, intake is attached to the patient's checked-in appointment for today and moves to the visit when the provider starts it. (2) Follow-up list: a read-only list for the receptionist of visits with follow_up_needed and their dates (patient, provider, follow-up date, note, whether an appointment is already booked) with a Book follow-up action, without any clinical content. (3) Patient medical lists (allergies, chronic conditions, current medications) stay editable by the receptionist through patients:update — no change. Out of scope: payments before confirmation and invoices (billing), WhatsApp/messages (communication)."

**Source**: the owner's list of the receptionist's duties (2026-09-30). The receptionist opens patient files,
organises appointments, confirms bookings, and handles patients who arrive without a booking. As a secondary duty
the receptionist may also fill in the vital signs, height, weight, chronic diseases and allergies before the
doctor sees the patient, collect invoices after the services, and follow up on cases and bookings. Today the
receptionist cannot record vital signs at all (there is nowhere to put them), cannot see any visit (so cannot see
which patients are due a follow-up), and reaches the patient's chronic conditions and allergies only through the
patient file.

**Spec sections implemented**:
- §9 Module 5: an intake record for a visit (vital signs, height, weight) and its display on the visit page and
  in the visit summary.
- §7 Module 3: no change to the patient's medical lists (they stay editable through the patient file).
- §8: the checked-in appointment carries the intake until the visit starts.
- §20: new rows for the intake and the follow-up list.

**phases.md items covered**: Phase 6 "UI/UX polish" (front-desk workflow). A line is added to `phases.md` when
this feature is planned.

**MVP spec amendment (v1.15, applied to `docs/mvp-specification-v1.md` on 2026-10-01, before planning —
constitution I)**:
- §9: the *VisitIntake* entity, rule 17 (the intake), rule 18 (who records and reads it, and when), rule 19 (the
  follow-up list) and the five endpoints.
- §19: the new table's indexes and the follow-up index on visits.
- §20: rows for the two new permissions (Encounters *Record intake*, Follow-ups *Read*).
- §21: *Front-Desk Intake* edge cases.

**Out of scope**:
- Collecting payment before confirming a booking, invoices and payments (billing).
- WhatsApp or any other message to the patient (communication centre).
- Charts or trends of vital signs over time, and clinical alerts on abnormal values.
- Giving the receptionist any other view of a visit (diagnoses, notes, procedures, chart).
- Editing the patient's allergies, chronic conditions or medications in a new place (the patient file stays the
  place).

## Clarifications

### Session 2026-10-01

- Q: Besides blood pressure, pulse, temperature, weight and height, which other measurements should the intake
  record? → A: Respiratory rate, oxygen saturation and blood sugar (with a fasting / random mark). No pain score.
- Q: Who may see the intake values on an appointment? → A: Only users who can read the appointment and who also
  either may record an intake or may read visits. Other appointment readers (for example a custom role with only
  the right to read appointments) see none.
- Q: How does a follow-up row leave the list when the patient never comes back? → A: It is never deleted. Rows
  more than 12 months overdue are left out of the default list and are shown with an *Older* filter.
- Q: After the doctor starts the visit, can the receptionist still change the intake from the appointment? → A:
  Yes, while the visit is in progress, with every change audited. It is read-only once the visit is completed or
  cancelled.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The receptionist records the patient's intake at the desk (Priority: P1)

A patient is checked in. Before they go in to the doctor, the receptionist opens the patient's appointment for
today and records blood pressure, pulse, respiratory rate, temperature, oxygen saturation, blood sugar, weight and
height, with an optional note. The receptionist sees the body-mass index straight away. Nothing else about the
patient's care is shown to them.

**Why this priority**: it is the owner's main new duty for the front desk and the only one with no place in the
system today. It is also useful to the doctor at once.

**Independent Test**: check a patient in, record an intake from the appointment as a receptionist, then start the
visit as the doctor and see the same values in the visit. The receptionist never sees the visit page.

**Acceptance Scenarios**:

1. **Given** a checked-in appointment for today, **When** the receptionist opens it, **Then** a *Record intake*
   action is offered, and saving the values shows them on the appointment together with the body-mass index.
2. **Given** an appointment that is not checked in yet, **When** the receptionist opens it, **Then** intake can
   still be recorded for a scheduled or confirmed appointment of today, and is shown as soon as the patient is
   checked in.
3. **Given** an intake recorded on the appointment, **When** the provider starts the visit from that appointment,
   **Then** the intake is part of the visit with no re-typing.
4. **Given** a walk-in booked and checked in with the walk-in check-in, **When** the receptionist records the
   intake, **Then** it works the same as for a booked appointment.
5. **Given** a receptionist, **When** they open any visit page, **Then** they are refused as today. The intake is
   the only clinical information that reaches them, and only on the appointment.
6. **Given** a value that cannot be true (for example a pulse of 900), **When** the receptionist saves, **Then**
   the field is refused with a clear message and nothing is saved.
7. **Given** an intake on an appointment whose visit is in progress, **When** the receptionist corrects a value
   from the appointment, **Then** the change is saved, the doctor sees it in the visit, and the audit log shows the
   old and the new value. Once the visit is completed or cancelled the receptionist sees the values read-only.
8. **Given** a user who can read appointments but can neither record an intake nor read visits (for example a
   custom role with only the right to read appointments), **When** they open the appointment, **Then** no intake value and no *Record intake* action is shown,
   and the response carries no intake.

---

### User Story 2 - The doctor sees and edits the intake inside the visit (Priority: P1)

In the visit, the *Complaint* step shows an *Intake* area with the recorded values and the body-mass index. The
doctor or the assistant can correct or add values. The visit summary lists the intake too.

**Why this priority**: recording is only worth it if the doctor sees it where they work, and a doctor must be
able to correct a wrong reading.

**Independent Test**: open a visit with an intake, see the values in *Complaint* and in *Summary*, edit one value,
and see the change. Open a visit without one, and add one there.

**Acceptance Scenarios**:

1. **Given** a visit with an intake, **When** the doctor opens *Complaint*, **Then** the *Intake* area shows each
   value with its unit and the body-mass index.
2. **Given** a visit with no intake, **When** the doctor or assistant opens it, **Then** the area offers *Record
   intake* and saving it ticks nothing else and blocks nothing.
3. **Given** a completed or cancelled visit, **When** anyone opens it, **Then** the intake is shown read-only.
4. **Given** the assistant on an in-progress visit in their branch, **When** they record or edit the intake,
   **Then** it is saved (the assistant already records symptoms and signs there).
5. **Given** the visit summary, **When** an intake exists, **Then** it appears as a row with a *Go to step* link;
   when none exists the row says *Not recorded*, without a warning (an intake is optional).

---

### User Story 3 - The receptionist follows up cases (Priority: P2)

The receptionist opens a *Follow-ups* list of visits where the doctor asked for a follow-up. Each row shows the
patient, the provider, the follow-up date, the doctor's follow-up note and whether an appointment is already
booked. From a row, the receptionist can go to *Book follow-up* with the patient, provider and date filled in. No
diagnosis, note, procedure or chart is shown.

**Why this priority**: it turns the doctor's follow-up request into bookings without the receptionist reading
clinical records. It is separate from intake and can ship after it.

**Independent Test**: complete a visit with a follow-up needed and a date, then as a receptionist find the row
in *Follow-ups*, book from it, and see the row show as booked.

**Acceptance Scenarios**:

1. **Given** completed visits with a follow-up needed, **When** the receptionist opens *Follow-ups*, **Then** each
   is listed with patient, provider, date, note and a *Booked* or *Not booked* mark, sorted by date, with overdue
   dates marked.
2. **Given** a row that is *Not booked*, **When** the receptionist chooses *Book follow-up*, **Then** the booking
   dialog opens with patient, provider, follow-up date and type *Follow-up* already set.
3. **Given** the patient already has an upcoming scheduled or confirmed appointment on or after today with that
   provider, **When** the list loads, **Then** the row shows *Booked* with that appointment's date.
4. **Given** a doctor, **When** they open *Follow-ups*, **Then** they see only their own patients' rows.
5. **Given** a visit that has a follow-up needed but no date, **When** the list loads, **Then** it is listed as
   *No date* at the end.
6. **Given** a user without the follow-up permission, **When** they try the list, **Then** it is not offered and
   the request is refused.
7. **Given** a row whose follow-up date is more than 12 months in the past, **When** the default list loads,
   **Then** the row is left out, and it is listed again when the receptionist turns on the *Older* filter.

---

### User Story 4 - Allergies and chronic conditions stay one click from the desk (Priority: P3)

While recording the intake, the receptionist can see and change the patient's allergies, chronic conditions and
current medications through the patient file, as they can today. The intake dialog shows a link to the patient
file for that purpose. No new place to edit them is added.

**Why this priority**: the capability already exists; this only makes it easy to reach from the intake.

**Independent Test**: from the intake dialog, follow the link to the patient file, edit an allergy, and come back.

**Acceptance Scenarios**:

1. **Given** the intake dialog, **When** the receptionist follows *Patient file*, **Then** the file opens, and an
   allergy saved there is visible on the patient alerts of the next visit.

---

### Edge Cases

- **Two intakes for one visit:** an appointment has one intake. Saving again edits it (values are replaced, not
  added), and the audit log shows who changed what.
- **The appointment is cancelled or a no-show:** its intake is kept for the record but is not carried into any
  visit and is not shown on the patient's next appointment.
- **The visit is started without an appointment (a walk-in visit by the doctor):** the doctor records the intake
  in the visit.
- **The patient is checked in for two appointments on one day:** each appointment has its own intake.
- **The appointment is rescheduled:** the intake stays with the appointment.
- **Optional values:** any subset of the values may be recorded. An intake with no values and no note is refused.
- **Units:** blood pressure in mmHg, pulse in beats per minute, respiratory rate in breaths per minute,
  temperature in °C, oxygen saturation in %, blood sugar in mg/dL, weight in kg and height in cm, in all languages.
  Values are shown with the unit; digits follow the interface language.
- **Blood sugar mark:** a blood-sugar value carries a *Fasting* or *Random* mark. When the user does not choose,
  it is *Random*. The mark without a value is not saved.
- **A correction after the visit started:** the receptionist may still correct the intake from the appointment
  while the visit is in progress. The visit shows the corrected values the next time it loads; the audit log keeps
  both versions.
- **A follow-up nobody booked for over a year:** the row is kept. It leaves the default list 12 months after its
  follow-up date (for a row without a date, 12 months after the visit) and stays reachable with the *Older* filter.
- **Body-mass index:** shown only when both weight and height are present and in range; otherwise the row says
  *Not enough data*. It is never stored.
- **A child patient:** the same fields apply. No adult reference ranges are applied or shown.
- **Inactive or deceased patient:** intake cannot be recorded (as for other clinical records).
- **The visit is completed while an intake was recorded on the appointment:** the intake was already carried when
  the visit started; nothing is lost.
- **Follow-up list and an archived patient:** rows of inactive or deceased patients are left out.
- **A follow-up already completed by a later visit:** if the patient has a completed visit with that provider
  after the follow-up's visit, the follow-up is done and its row is left out of the list.

## Requirements *(mandatory)*

### Functional Requirements

**Intake record**

- **FR-001**: The system MUST let an authorised user record, for a patient's appointment of today or for a visit,
  one intake made of: systolic and diastolic blood pressure, pulse, respiratory rate, temperature, oxygen
  saturation, blood sugar with a *Fasting* or *Random* mark (*Random* when not chosen), weight, height and an
  optional note. Every value is optional, but an intake needs at least one value or a note.
- **FR-002**: The system MUST validate each value against a plausible range and refuse the whole save with a
  field-level message when one is out of range: systolic 50–260, diastolic 30–160 (and lower than systolic),
  pulse 20–250, respiratory rate 4–80 breaths per minute, temperature 30.0–45.0 °C, oxygen saturation 50–100 %,
  blood sugar 20–800 mg/dL, weight 0.5–500 kg and height 20–260 cm.
- **FR-003**: The system MUST calculate the body-mass index from weight and height for display and MUST NOT store it.
- **FR-004**: An intake MUST belong to one appointment, one visit or both. When a visit is started from an
  appointment that has an intake, the intake MUST become part of the visit and stay linked to the appointment.
- **FR-005**: Saving an intake for something that already has one MUST replace its values and record the change in
  the audit log (who, when, before and after).
- **FR-006**: An intake MUST NOT be recorded or changed for an inactive or deceased patient, for a cancelled or
  no-show appointment, or for a completed or cancelled visit. While the visit is in progress it MAY still be
  changed, from the visit or from its appointment, by anyone who may record it there.

**Who can do what**

- **FR-007**: The system MUST have a permission to record an intake, granted by default to the receptionist, the
  assistant, the doctor, the admin and the owner. A doctor is limited to their own patients' visits and
  appointments, like their other clinical rights.
- **FR-008**: A receptionist MUST be able to see and record an intake only through the appointment. They MUST NOT
  gain access to the visit page, the visit list, the visit's findings, notes, procedures, chart or plan, and no
  other clinical field may appear in the intake response for the appointment.
- **FR-009**: Reading an intake on an appointment MUST require the permission to read that appointment together
  with either the permission to record an intake or the permission to read visits; any other appointment reader
  MUST receive the appointment without the intake. Reading it on a visit MUST require the permission to read that
  visit.

**Where it shows**

- **FR-010**: The visit page MUST show an *Intake* area inside the *Complaint* step with the values, their units
  and the body-mass index, with *Record intake* or *Edit* for those who may, and the values read-only on a
  completed or cancelled visit.
- **FR-011**: The visit summary MUST list the intake as a row with a *Go to step* link, and *Not recorded* when
  there is none. An empty intake MUST NOT produce a warning and MUST NOT affect any step's completion mark.
- **FR-012**: The appointment dialog MUST offer *Record intake* to those who may, for a scheduled, confirmed or
  checked-in appointment of today, and *Edit* while that appointment's visit is in progress. It MUST show the
  recorded values and the body-mass index to those who may read the intake (FR-009), read-only once the visit is
  completed or cancelled.
- **FR-013**: The intake dialog MUST link to the patient file (for allergies, chronic conditions and current
  medications) when the user may open it.

**Follow-up list**

- **FR-014**: The system MUST provide a read-only follow-up list of visits with a follow-up needed, showing patient,
  provider, follow-up date, the follow-up note, whether the patient has an upcoming scheduled or confirmed
  appointment on or after today with that provider, and no other clinical content.
- **FR-015**: The follow-up list MUST be available through its own permission, granted by default to the
  receptionist, the doctor (own patients only), the admin and the owner. It MUST NOT grant read access to visits.
- **FR-016**: The list MUST sort by follow-up date with overdue rows marked and rows without a date last, MUST
  leave out inactive and deceased patients and rows already followed by a later completed visit, and MUST be
  filterable by provider and by *Not booked*. Rows more than 12 months past their follow-up date (or, without a
  date, past their visit) MUST be left out by default and shown with an *Older* filter; no row is ever deleted.
- **FR-017**: *Book follow-up* on a row MUST open the booking dialog with the patient, provider, date and type
  *Follow-up* set, and the row MUST show *Booked* after the booking is made.

**General**

- **FR-018**: Every string MUST exist in English and Arabic, and the new screens MUST mirror correctly in Arabic.
- **FR-019**: Existing rights MUST be unchanged for every role that does not gain a new permission, and an
  existing custom role MUST NOT gain either new permission on its own.
- **FR-020**: Every write MUST be audited, and the intake MUST appear in the patient timeline as part of its visit
  or appointment without adding a separate timeline entry.

### Key Entities *(include if feature involves data)*

- **Visit intake**: the vital signs and body measures recorded before the doctor sees the patient. Attributes:
  systolic and diastolic pressure, pulse, respiratory rate, temperature, oxygen saturation, blood sugar and its
  fasting / random mark, weight, height, note, who recorded it and when. It belongs
  to an appointment, a visit or both, and to the patient's branch. The body-mass index is derived, never stored.
- **Follow-up row (derived)**: a view of a visit whose follow-up was requested, with the patient, provider, date,
  note and booking state. It is not stored.
- **Appointment / Visit / Patient**: existing entities. The appointment gains an intake it carries to the visit.
  The visit's follow-up fields are unchanged. The patient's medical lists are unchanged.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A receptionist can record a complete intake (all nine values) for a checked-in patient in under 90
  seconds from opening the appointment.
- **SC-002**: The doctor sees the intake in the visit with 0 re-typing and 0 extra clicks after starting the visit.
- **SC-003**: A receptionist can turn a follow-up request into a booked appointment in at most 3 clicks from
  opening *Follow-ups*.
- **SC-004**: A receptionist cannot see any diagnosis, note, procedure, chart or plan in 100% of the pages and
  responses reachable with their permissions (checked by the permission-matrix tests).
- **SC-005**: 100% of out-of-range values are refused with a message that names the field and the allowed range.
- **SC-006**: 0 visits are blocked from completing because an intake is missing.

## Assumptions

- The intake is attached to the appointment first because the receptionist cannot open a visit and a visit does
  not exist until the provider starts it. The visit inherits it at that moment.
- The doctor and the assistant can also record it directly in the visit, which covers a visit started without an
  appointment.
- The plausible ranges in FR-002 catch typing mistakes (a misplaced decimal or a swapped field); they are not
  clinical limits and do not warn about abnormal-but-possible readings.
- One intake per appointment or visit is enough for the first version. Repeated readings during a long visit and
  trends are a later addition.
- The follow-up list reads the follow-up fields that already exist on the visit; no new follow-up data is added.
- "Booked" means a scheduled or confirmed appointment on or after today for the same patient and provider; a
  checked-in or completed appointment does not count.
- Roles and permissions already in the system are unchanged apart from the two new ones; an owner can grant them
  to a custom role.
- Payment before confirming a booking, invoices and WhatsApp follow-up are separate later features.
- The feature builds on the walk-in check-in (patients arriving without a booking get an appointment and are
  checked in), so every arriving patient has an appointment to hold the intake.
