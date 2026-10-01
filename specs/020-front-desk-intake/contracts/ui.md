# UI Contracts: Front-Desk Intake (020)

Kit components and token classes only. Every string is in `client/public/locales/{en,ar}`. Layouts use logical
utilities, so Arabic mirrors without overrides.

## 1. `IntakeDialog` (`client/src/components/intake/IntakeDialog.tsx`)

**Props**: `{ open, onClose, target: { kind: 'appointment' | 'encounter'; id: string }, patient: { id: string;
name: string }, initial: Intake | null, onSaved(intake: Intake) }`.

**Layout** (kit `Modal`, title *Record intake* or *Edit intake*, the patient's name under it):

| Order | Control | Notes |
|---|---|---|
| 1 | Blood pressure: two `Input`s, systolic then diastolic | the pair is `dir="ltr"` with a `/` between them; unit mmHg |
| 2 | Pulse | bpm |
| 3 | Respiratory rate | breaths/min |
| 4 | Temperature | °C, one decimal |
| 5 | Oxygen saturation | % |
| 6 | Blood sugar + `SegmentedControl` *Fasting / Random* | mg/dL; the control is disabled until a value is typed; default *Random* |
| 7 | Weight | kg |
| 8 | Height | cm |
| 9 | Body-mass index | read-only line, live; *Not enough data* without weight and height in range |
| 10 | Note | `Textarea`, max 1000 |

- **Inputs**: `inputMode="decimal"`. Arabic-Indic digits and `٫` are folded to ASCII before parsing. Each field's
  hint shows its range and unit from `INTAKE_FIELDS`.
- **Checks before sending**: out-of-range and diastolic ≥ systolic are shown on the field, and *Save* is not sent.
  An empty form shows `intake.empty`.
- **Server errors**: mapped to the fields with `useFieldErrors`; the typed values are kept.
- **Patient file link**: a link *Patient file (allergies, chronic conditions, medications)* shown with
  `patients:read`. It opens `/patients/:id` in a new tab, so typed values are kept (FR-013).
- **Keyboard**: focus starts on systolic; Tab follows the table order; Enter in a field saves.
- **After save**: a success toast, `onSaved(intake)`, and the dialog closes.

## 2. `IntakeValues` (`client/src/components/intake/IntakeValues.tsx`)

**Props**: `{ intake: Intake }`. A compact definition list:
- one item per recorded value with its unit (blood pressure as `120/80 mmHg` inside `dir="ltr"`; blood sugar with
  its *Fasting* or *Random* mark);
- the body-mass index, or *Not enough data*;
- the note when present;
- *Recorded by {name}, {time}* and, after a change, *Updated by {name}, {time}*.

Numbers are formatted in the interface language. Values that were not recorded are not listed.

## 3. Appointment dialog (`AppointmentIntakeSection` inside `AppointmentDialog`)

- **Shown** only when `canReadOnAppointment(can)`: `appointments:read` and (`encounters:record_intake` or
  `encounters:read`). Without it nothing is rendered and no request is made.
- **Content**: a section titled *Intake* under the appointment details. It loads the intake when the dialog opens:
  a `Skeleton` while loading, `IntakeValues` when there is one, *No intake recorded* otherwise.
- **Action**: a secondary `Button` *Record intake* (or *Edit intake*) when `canRecordOnAppointment(can,
  appointment, today)`:
  - `encounters:record_intake`;
  - status `scheduled`, `confirmed` or `checked_in` with `date === localToday()`, or status `in_progress`.
- A completed, cancelled or no-show appointment shows the values read-only with no action.
- The section never shows any visit content.

## 4. Visit page (`EncounterIntakeCard` in `#step-complaint`)

- A `Card` titled *Intake*, placed above the complaint card inside the *Complaint* step.
- It loads the visit's intake with the page. `IntakeValues` when there is one, *No intake recorded* otherwise.
- *Record intake* / *Edit intake* is shown when `canRecordInVisit(can, encounter)`: `encounters:record_intake` and
  the visit is in progress. A completed or cancelled visit is read-only.
- Saving changes no step mark and no warning.

## 5. Visit summary (`VisitSummaryCard`)

One new row directly under the complaint row, built with the existing `row('complaint', label, value)` helper:
- label *Intake*;
- value: `summaryLine(intake, t)` — the recorded values in one line (for example `BP 120/80 · Pulse 72 · Temp
  36.8 °C · BMI 25.2`), or *Not recorded*;
- the row's *Go to step* button scrolls to *Complaint*.

No warning is added for a missing intake.

## 6. Follow-ups page (`client/src/pages/FollowUps.tsx`, route `/follow-ups`)

- **Access**: `RequirePermission permission="follow_ups:read"`. Nav entry *Follow-ups* (`nav.follow_ups`) with
  `permissions: ['follow_ups:read']`, after *Waitlist*.
- **Header**: `PageHeader` *Follow-ups* with a one-line description.
- **Filters** (`FilterBar`):
  - provider `Select` (hidden for a user whose `follow_ups:read` is own-scope);
  - `Chip` toggle *Not booked*;
  - `Chip` toggle *Older* (rows more than 12 months overdue).
- **Table**:

| Column | Content |
|---|---|
| Patient | name (a link to the patient file with `patients:read`), patient number, phone (`dir="ltr"`) |
| Provider | name |
| Follow-up date | the date; a danger `Badge` *Overdue* when `overdue`; *No date* when missing |
| Note | the follow-up note, clamped to two lines with the full text in `title` |
| Booking | success `Badge` *Booked* with the appointment date, or neutral `Badge` *Not booked* |
| Action | `Button` *Book follow-up* when not booked and the user has `appointments:create` |

- **Book follow-up**: `navigate('/appointments', { state: { bookPatient: row.patient, date, providerId:
  row.provider.id, type: 'follow_up' } })`, where `date` is the follow-up date, or today when it has passed or is
  missing. The booking dialog opens prefilled (the existing `BookingRequest` in `Appointments.tsx`).
- **States**: `Skeleton` rows while loading; `EmptyState` *No follow-ups to book* when the list is empty; an
  `Alert` with *Retry* on a failed load. `Pagination` under the table.
- No visit link, diagnosis, note, procedure, chart or plan is shown.

## 7. Locale keys

**Client** (`en` and `ar`):
- `nav.follow_ups`
- `resources.follow_ups`, `actions.record_intake`
- `intake.title`, `intake.record`, `intake.edit`, `intake.none`, `intake.not_recorded`, `intake.empty`,
  `intake.saved`, `intake.patient_file`, `intake.recorded_by`, `intake.updated_by`, `intake.bmi`,
  `intake.bmi_missing`, `intake.range_hint`, `intake.out_of_range`, `intake.diastolic_below_systolic`
- `intake.fields.{blood_pressure, systolic, diastolic, pulse, respiratory_rate, temperature, oxygen_saturation,
  blood_glucose, weight, height, notes}`
- `intake.units.{mmhg, bpm, breaths, celsius, percent, mgdl, kg, cm}`
- `intake.glucose_timing.{fasting, random}`
- `intake.short.{bp, pulse, rr, temp, spo2, glucose, weight, height, bmi}` (the summary line)
- `follow_ups.title`, `follow_ups.description`, `follow_ups.empty`, `follow_ups.load_failed`,
  `follow_ups.book`, `follow_ups.booked`, `follow_ups.booked_on`, `follow_ups.not_booked`, `follow_ups.overdue`,
  `follow_ups.no_date`, `follow_ups.filters.{provider, all_providers, not_booked, older}`,
  `follow_ups.columns.{patient, provider, date, note, booking}`
- `audit.entities.visit_intake`
- Added during implementation: `intake.glucose_timing.label` (the name of the *Fasting / Random* group),
  `intake.load_failed`, `follow_ups.retry` (the kit has no shared *Retry* label)

**Server** (`en` and `ar`):
- `errors.intake_not_editable`, `errors.intake_empty`
- `messages.intake_saved`
- `validation.out_of_range`, `validation.diastolic_below_systolic`
- `fields.{systolic, diastolic, pulse, respiratory_rate, temperature, oxygen_saturation, blood_glucose,
  glucose_timing, weight, height}`
