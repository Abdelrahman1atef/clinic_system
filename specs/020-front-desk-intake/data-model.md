# Data Model: Front-Desk Intake (020)

This feature adds one migration, `<ts>_visit_intake`, created with `npm run prisma:migrate -- --name visit_intake`.
It carries three hand-written CHECK constraints and a permission data step (research R1). The authority is MVP
v1.15 §9 (`VisitIntake`, rules 17–19), §19 and §20.

## Enum

```prisma
/// Spec §9 (v1.15) — when the blood-sugar reading was taken.
enum GlucoseTiming { fasting random }
```

## `visit_intakes` (`VisitIntake`)

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| branch_id | uuid FK → branches | the appointment's or the visit's branch |
| patient_id | uuid FK → patients | the patient must be active to save |
| appointment_id | uuid FK → appointments, null, **unique** | `ON DELETE RESTRICT` |
| encounter_id | uuid FK → encounters, null, **unique** | set by a save from the visit; `ON DELETE SET NULL` |
| systolic | smallint null | 50–260 mmHg |
| diastolic | smallint null | 30–160 mmHg, lower than `systolic` when both are set |
| pulse | smallint null | 20–250 per minute |
| respiratory_rate | smallint null | 4–80 per minute |
| temperature | decimal(3,1) null | 30.0–45.0 °C |
| oxygen_saturation | smallint null | 50–100 % |
| blood_glucose | smallint null | 20–800 mg/dL |
| glucose_timing | GlucoseTiming null | only with `blood_glucose`; `random` when not chosen |
| weight | decimal(5,2) null | 0.50–500.00 kg |
| height | decimal(4,1) null | 20.0–260.0 cm |
| notes | text null | ≤ 1000 |
| recorded_by | uuid FK → users | set on the first save |
| updated_by | uuid FK → users, null | set on every later save |
| created_at / updated_at | timestamptz | |

**Indexes**: unique `(appointment_id)`, unique `(encounter_id)`, `(patient_id, created_at)`.

**CHECK constraints** (hand-written in the migration):
- `appointment_id IS NOT NULL OR encounter_id IS NOT NULL`
- `diastolic IS NULL OR systolic IS NULL OR diastolic < systolic`
- `glucose_timing IS NULL OR blood_glucose IS NOT NULL`

**Back-relations**: `Branch.visit_intakes`, `Patient.visit_intakes`, `Appointment.intake` (0..1),
`Encounter.intake` (0..1), `User` (recorder, updater).

**Lifecycle**: a row is created by the first save and replaced in place by later saves. It is never deleted.

## `encounters` (changed)

One new index, `(branch_id, follow_up_needed, follow_up_date)`. No column changes.

## Ranges (`INTAKE_FIELDS` in `server/src/shared/intake.ts`, mirrored on the client)

| Field | Min | Max | Decimals | Unit |
|---|---|---|---|---|
| systolic | 50 | 260 | 0 | mmHg |
| diastolic | 30 | 160 | 0 | mmHg |
| pulse | 20 | 250 | 0 | bpm |
| respiratory_rate | 4 | 80 | 0 | breaths/min |
| temperature | 30 | 45 | 1 | °C |
| oxygen_saturation | 50 | 100 | 0 | % |
| blood_glucose | 20 | 800 | 0 | mg/dL |
| weight | 0.5 | 500 | 2 | kg |
| height | 20 | 260 | 1 | cm |

## Computed values (never stored)

- `bmi = weight / (height / 100)²`, one decimal, only when both are present.
- A follow-up row and its `booked`, `overdue` and done states (research R7).

## Which row a parent reads and writes (research R2)

| Parent | Row |
|---|---|
| Appointment | `appointment_id` = the appointment |
| Visit with an appointment | `appointment_id` = the visit's appointment; a save also sets `encounter_id` = the visit |
| Visit without an appointment | `encounter_id` = the visit |

## Permissions (data step and `config/permissions.ts`)

| Pair | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| encounters:record_intake | all | all | own | all | all | — |
| follow_ups:read | all | all | own | — | all | — |

```ts
row('encounters', 'record_intake', true, true, 'own', true, true, false)
row('follow_ups', 'read',          true, true, 'own', false, true, false)
```

Existing organisations' system roles receive these once through the data step. Custom roles receive neither.

## Response shapes

```text
Intake {
  id, appointment_id, encounter_id,
  systolic, diastolic, pulse, respiratory_rate, temperature, oxygen_saturation,
  blood_glucose, glucose_timing, weight, height, notes,
  bmi,                                   // computed
  recorded_by { id, name }, updated_by { id, name } | null,
  created_at, updated_at
}

FollowUpRow {
  kind: 'follow_up',                     // 021 adds 'recall'
  id,                                    // the visit id (row key only; no visit data is returned)
  follow_up_date | null, follow_up_notes | null, overdue: boolean,
  patient { id, patient_number, first_name, last_name, first_name_ar, last_name_ar, phone },
  provider { id, first_name, last_name },
  booking { appointment_id, date, start_time } | null
}
```

## Client types (`client/src/api/intake.ts`, `client/src/api/follow-ups.ts`)

```text
Intake, IntakeInput (the nine values, glucose_timing, notes; null clears)
intakeApi: getForAppointment(id), saveForAppointment(id, input), getForEncounter(id), saveForEncounter(id, input)
FollowUpRow, FollowUpQuery { provider_id?, not_booked?, older?, skip?, take? }
followUpsApi: list(query) → { items, total, skip, take }
```
