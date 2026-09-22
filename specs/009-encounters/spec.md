# Feature Specification: Visit / Encounter Management

**Feature Branch**: `009-encounters`

**Created**: 2026-09-22

**Status**: Ready for planning

**Input**: User description: "Visit / encounter management — implements Spec §9 Module 5 (Encounter, Diagnosis, Procedure entities; encounter flow; business rules 1–9 including appointment auto-transitions and price snapshots; all encounter, diagnosis and procedure endpoints), the Encounter row of §18 and §21 Encounter edge cases 1–4; covers phases.md Phase 3 "Encounter CRUD", "Diagnosis management", "Procedure management", "Clinical encounter UI" and "Follow-up scheduling". Only providers may create or complete encounters; completing an encounter completes the appointment and updates the patient's last_visit_date."

**Spec sections implemented**: §9 Module 5 — Encounter, Diagnosis and Procedure entities, the encounter flow, business rules 1–9, and every endpoint listed in §9 (`/encounters`, `/encounters/:id/complete`, `/encounters/:id/diagnoses`, `/diagnoses/:id`, `/encounters/:id/procedures`, `/procedures/:id`); §18 Encounter state machine (In-progress → Completed → (Cancelled)) and the "Doctor opens encounter → clinical workflow → complete encounter" steps of the primary workflow; §20 Encounters rows (Read own / Create / Update own) and Services Read; §21 Encounter edge cases 1–4 and Appointment edge case 6 (walk-in); §7 rule 5 (`last_visit_date`) and the encounter source of the unified patient timeline; §21 Patient edge case 3 (alerts on clinical screens).

**phases.md items covered**: Phase 3 "Encounter CRUD", "Diagnosis management", "Procedure management", "Clinical encounter UI", "Follow-up scheduling". Retires the 008 follow-up "walk-in encounter without appointment (Appointment edge case 6) belongs to 009".

**Deferred to later features**: dental chart updates from procedures (010), planned-procedure completion (011, rule 7 — the link fields exist now, the status update lands with treatment plans), document attachment (014), invoice generation from an encounter (013), the full service catalogue CRUD (013 — this feature ships the read-only list only).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The doctor runs a visit from check-in to completion (Priority: P1)

A checked-in appointment on the doctor's calendar has a *Start visit* action. It opens an encounter (auto-numbered `ENC-00001`, `in_progress`, appointment → `in_progress`). The clinical screen shows the patient's alert banner (allergies, chronic conditions, medications, repeat no-shows), then lets the doctor record the chief complaint, clinical and examination notes, diagnoses, procedures and a follow-up decision, and finally *Complete visit* — which completes the appointment, stamps `end_time`, and sets the patient's `last_visit_date`.

**Why this priority**: this is the core clinical loop of the MVP; without it the appointment state machine ends at "checked-in" and nothing clinical is ever recorded.

**Independent Test**: book + check in an appointment, open the encounter from it, save notes, complete it; verify the appointment is `completed`, the patient's `last_visit_date` is today, and the encounter appears on the patient timeline.

**Acceptance Scenarios**:

1. **Given** an appointment in `checked_in` (or `in_progress`) for provider D, **When** D `POST /encounters { appointment_id }`, **Then** 201 with `encounter_number` `ENC-00001`, `status: in_progress`, `patient_id`/`provider_id`/`branch_id` copied from the appointment, and the appointment is now `in_progress` (rules 2–3).
2. **Given** an appointment in `scheduled`, `confirmed`, `completed`, `cancelled` or `no_show`, **When** an encounter is created from it, **Then** 409 with a translated message naming the required state (rule 2).
3. **Given** an appointment that already has a non-cancelled encounter, **When** a second encounter is created from it, **Then** 409 and the existing encounter's id is returned in `details`.
4. **Given** an open encounter, **When** D `PUT /encounters/:id { chief_complaint, clinical_notes, examination_notes, follow_up_needed: true, follow_up_date, follow_up_notes }`, **Then** 200 and the fields are stored; `follow_up_date` is required when `follow_up_needed` is true and must be a future date.
5. **Given** an open encounter carrying at least one of a chief complaint, notes, a diagnosis or a procedure, **When** D `POST /encounters/:id/complete`, **Then** 200, `status: completed`, `end_time` set, the linked appointment is `completed`, and the patient's `last_visit_date` equals `encounter_date` (rule 4, §7 rule 5).
6. **Given** a user with `is_provider = false` (receptionist, assistant, or an owner who is not a provider), **When** they create or complete an encounter, **Then** 403 `errors.providers_only` (rule 8) — even when their role grants `encounters:create`.
7. **Given** an encounter is completed, **When** it is opened again on the client, **Then** all fields are read-only and the *Reopen* action is visible only to owners/admins.

---

### User Story 2 - Diagnoses and procedures are recorded on the visit (Priority: P1)

Inside an open encounter the doctor adds diagnoses (name, primary/secondary, optional severity, notes) and procedures (optionally picked from the service list — which pre-fills the name and price — with quantity, unit price, discount, optional tooth number and surfaces, notes). Prices are snapshots: later changes to the service price never alter a recorded procedure.

**Why this priority**: diagnoses and procedures are the clinical content of the visit and the input of every downstream module (dental chart, treatment plans, invoicing, reports).

**Independent Test**: on an open encounter add two diagnoses and two procedures, change one, cancel one, list them; then change the service price and confirm the recorded procedure price is unchanged.

**Acceptance Scenarios**:

1. **Given** an open encounter, **When** `POST /encounters/:id/diagnoses { name: "Pulpitis", type: "primary", severity: "moderate" }`, **Then** 201 with `patient_id` denormalised from the encounter (rule 5); `GET /encounters/:id/diagnoses` lists it.
2. **Given** a diagnosis, **When** `PUT /diagnoses/:id` or `DELETE /diagnoses/:id`, **Then** 200 with the envelope (`DELETE` returns `{ id }` — the envelope helpers have no 204); a deleted diagnosis no longer lists but is retained (soft delete, constitution VIII) and the change is audited.
3. **Given** a service "Composite filling" priced 350, **When** `POST /encounters/:id/procedures { service_id, quantity: 2, discount: 50, tooth_number: 14, tooth_surface: ["M","O"] }`, **Then** 201 with `name` and `unit_price: 350` copied from the service, `total_price: 650`, `status: completed`, `performed_at` now, `provider_id` = the encounter's provider (rule 6).
4. **Given** the service price is later changed to 400, **When** the procedure is read, **Then** `unit_price` is still 350.
5. **Given** a procedure without `service_id`, **When** it is created with `name` and `unit_price`, **Then** 201 (standalone procedure, §21 Treatment Plan edge case 3); without `name` or `unit_price` → 400 field errors.
6. **Given** `discount` greater than `unit_price × quantity`, **When** created or updated, **Then** 400 `procedure.discount_exceeds_total` (mirrors §21 Billing rule 4).
7. **Given** a recorded procedure, **When** `PUT /procedures/:id { status: "cancelled" }`, **Then** 200 and the procedure stays listed with `status: cancelled` (there is no delete for procedures).
8. **Given** `tooth_number` outside 1–32 or 51–85, or a surface outside `M,O,D,B,L,I`, **Then** 400 field errors.
9. **Given** a completed encounter, **When** a diagnosis or procedure is added, changed or removed, **Then** 409 `encounter.not_editable` (rule 9).

---

### User Story 3 - Walk-ins, reassignments, reopening and cancellation (Priority: P2)

A doctor can open an encounter for a walk-in patient without any appointment. An open encounter can be handed to another provider. Owners/admins can reopen a completed encounter (audited) or cancel an open one; cancelling leaves the appointment `in_progress`, from which a fresh encounter can be opened. A patient may have several encounters on the same day.

**Why this priority**: these are the §21 edge cases that make the module usable in a real clinic day but each is a small increment on stories 1–2.

**Independent Test**: create an encounter with `patient_id` only; reassign it; complete it; reopen it as admin and edit; create and cancel a second encounter for the same patient today.

**Acceptance Scenarios**:

1. **Given** no appointment, **When** D `POST /encounters { patient_id, chief_complaint }`, **Then** 201 with `appointment_id: null`, `provider_id` = D, `branch_id` = D's branch, `encounter_date` = today (rule 1, edge case 1).
2. **Given** an open encounter of provider D, **When** an owner or D `PUT /encounters/:id { provider_id: E }` where E is a provider, **Then** 200 (edge case 4); when E is not a provider → 400 `provider_id` field error; when the encounter is completed → 409.
3. **Given** a completed encounter, **When** an owner/admin `POST /encounters/:id/reopen`, **Then** 200, `status: in_progress`, `end_time` cleared, the appointment (if any) returns to `in_progress`, and the audit log records the reopen (edge case 2); a doctor gets 403.
4. **Given** an open encounter, **When** `POST /encounters/:id/cancel { reason }`, **Then** 200, `status: cancelled`, and the linked appointment is left `in_progress` — rule 2 allows a fresh encounter to be opened from it; cancelling a completed encounter → 409.
5. **Given** patient P already has a completed encounter today, **When** a new encounter is created for P today, **Then** 201 (edge case 3).

---

### User Story 4 - Encounters are found, scoped and visible on the patient (Priority: P2)

Reception and clinicians find encounters by patient, provider, status and date range; doctors and assistants see only their own; the patient profile timeline lists the patient's encounters with their diagnosis/procedure counts, and *Start visit* is a quick action on the profile.

**Why this priority**: listing and scoping are needed for the day-to-day screens but do not change what is recorded.

**Independent Test**: create encounters for two providers, list as each and as owner, filter by status/date; open a patient profile and see the encounter in the timeline.

**Acceptance Scenarios**:

1. **Given** encounters of providers D and E, **When** D `GET /encounters`, **Then** only D's (scope `own`); when the owner lists, **Then** all in the branch; `?patient_id=&provider_id=&status=&from=&to=&page=&limit=` filter and paginate with `total`.
2. **Given** D, **When** D `GET /encounters/:id` for E's encounter, **Then** 404 (own-scope reads never reveal another provider's records); a receptionist gets 403 (§20).
3. **Given** a patient with an encounter, **When** `GET /patients/:id/timeline`, **Then** an `encounter` item appears (`ENC-…`, status, chief complaint, counts of diagnoses/procedures) and `?types=encounter` filters to it; the patient profile cache is invalidated by encounter writes.
4. **Given** `GET /encounters/:id`, **Then** the response embeds the patient summary (name, number, alerts), provider, appointment (if any), diagnoses and procedures so the clinical screen loads in one request.
5. **Given** `GET /services?status=active`, **Then** the branch's services (`id, name, duration, price`) for the procedure picker (`services:read`).

### Edge Cases

- Creating an encounter from an appointment of another branch or organisation → 404.
- `patient_id` provided together with `appointment_id` and they disagree → 400 `appointment.patient_mismatch`.
- Provider creating from an appointment assigned to a different provider: allowed for owners/admins (they may open any appointment); a doctor holding `appointments:read` at `own` scope may only open their own appointments → 404 otherwise (the appointment is loaded through the appointment module's own-scope read).
- Completing an encounter whose appointment was cancelled or marked no-show meanwhile → the encounter completes; the appointment is left as is and the response carries `warnings: ["appointment_not_updated"]`.
- Completion requires at least one of `chief_complaint`, `clinical_notes`, `examination_notes`, a diagnosis or a procedure → otherwise 400 `encounter.empty`.
- Concurrent completion: the second `complete` on an already completed encounter → 409 (idempotency is not silently assumed).
- Encounter numbers come from the per-organisation `sequence_counters` (`encounters`) so concurrent creations never collide and cancelled encounters do not free their number.
- Inactive or deceased patient (`PatientStatus` `inactive` / `deceased`) → creating an encounter is blocked with 409 `patient.inactive`.
- A doctor whose `is_provider` flag is switched off while an encounter is open can still be *listed* as its provider; new writes require reassignment.
- Arabic: every label, status, validation and 409/403 message has an `ar` twin; numbers and tooth notation stay LTR.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Entities `encounters`, `diagnoses`, `procedures` exactly as §9 (UUID PKs, `branch_id`, timestamps, `status` enums `in_progress/completed/cancelled`, `primary/secondary`, `mild/moderate/severe`, `completed/cancelled`; `deleted_at` on diagnoses for soft delete; `cancel_reason` on encounters), `encounter_number` unique per organisation from `sequence_counters`, `ENC-` + 5-digit zero-padded; §19 index `(patient_id, encounter_date)` plus `(branch_id, encounter_date)`, `(provider_id, status)`, `(appointment_id)`, `diagnoses(encounter_id)`, `procedures(encounter_id)`, `procedures(patient_id)`.
- **FR-002**: `POST /encounters` (from appointment or walk-in), `GET /encounters` (filters, pagination, `own` scope), `GET /encounters/:id` (embedded patient summary + alerts, provider, appointment, diagnoses, procedures), `PUT /encounters/:id` (notes, follow-up, provider reassignment — open encounters only), `POST /encounters/:id/complete`, `POST /encounters/:id/cancel`, `POST /encounters/:id/reopen` (owner/admin only).
- **FR-003**: Appointment transitions driven by the encounter: create → `in_progress`; complete → `completed`; reopen → back to `in_progress`; cancel → left as is. Creation only from `checked_in`/`in_progress`; at most one non-cancelled encounter per appointment.
- **FR-004**: Only users with `is_provider = true` may create, complete or be assigned as provider of an encounter; the §20 matrix (`encounters:read own / create / update own`) is enforced in addition, with `own` = `provider_id` equals the caller.
- **FR-005**: `POST/GET /encounters/:id/diagnoses`, `PUT/DELETE /diagnoses/:id`; `POST/GET /encounters/:id/procedures`, `PUT /procedures/:id`; all writes require the parent encounter to be `in_progress`; `patient_id` is denormalised; procedure price is a snapshot with `total_price = unit_price × quantity − discount`, discount ≤ subtotal, tooth number 1–32 / 51–85, surfaces ⊆ {M,O,D,B,L,I}; `treatment_plan_id` / `planned_procedure_id` accepted and stored for 011 (no validation of their targets yet beyond UUID format).
- **FR-006**: Completing sets `end_time`, `patients.last_visit_date = encounter_date`, invalidates the patient profile cache; every encounter/diagnosis/procedure write is audited and invalidates the patient cache.
- **FR-007**: `GET /services` (read-only, `services:read`, `status` filter) and an idempotent seed of a handful of default dental services so the procedure picker is usable before 013.
- **FR-008**: Patient timeline registers an `encounter` source (title key with encounter number and chief complaint, status, diagnosis/procedure counts, `ref` to the encounter).
- **FR-009**: Client: *Start visit* on checked-in/in-progress appointments (Appointments page dialog) and on the patient profile quick actions; *Encounter* page `/encounters/:id` with the patient alert banner, notes form with explicit *Save*, diagnoses and procedures tables with add/edit dialogs, follow-up card with a *Book follow-up* shortcut, *Complete visit* / *Cancel visit* / *Reopen* actions by permission and state, read-only mode when not `in_progress`; *Visits* list page `/encounters` with filters and pagination; patient profile timeline shows encounter items and links to them; sidebar entry *Visits* for roles with `encounters:read`; en/ar; kit components only.
- **FR-010**: Existing appointment, patient, RBAC-matrix and timeline tests keep passing; the §20 replay test covers the new `encounters` and `services` routes.

### Key Entities

- **Encounter**: one clinical visit of a patient with one provider in one branch, optionally born from an appointment; numbered, dated, with complaint/notes/follow-up and a status (`in_progress` → `completed` / `cancelled`, reopen by admin).
- **Diagnosis**: a named finding on an encounter (primary/secondary, severity), also tagged with the patient for timeline queries; soft-deleted.
- **Procedure**: a service performed during an encounter with a price snapshot (quantity, unit price, discount, total), optional tooth/surfaces, links reserved for treatment plans; `completed` or `cancelled`.
- **Service (read-only here)**: the catalogue entry a procedure may be picked from; owned by 013.
- **Appointment / Patient (existing)**: driven by the encounter (status transitions, `last_visit_date`, timeline).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Server tests cover: creation from each appointment state (allowed and refused), walk-in, duplicate active encounter, provider-only rule for non-providers with the grant, own-scope list/read for doctors vs owner, update on open vs completed, complete (appointment → completed, `last_visit_date`, `end_time`, empty encounter refused), cancel/reopen transitions and permissions, diagnoses CRUD + soft delete, procedures create/price snapshot/discount bound/tooth validation/cancel, `GET /services`, timeline registration + cache invalidation, encounter number concurrency (ten concurrent → ten distinct), §20 replay for the new routes, Arabic messages.
- **SC-002**: A migration adds the three tables, enums and indexes; `npm run prisma:deploy` on a fresh database and on the current one succeeds; seed remains idempotent.
- **SC-003**: Client tests cover: *Start visit* from the appointment dialog and the patient profile, the encounter page in edit and read-only modes (actions by permission/state), adding a diagnosis and a procedure (service pick pre-fills name/price, total recomputes, server field errors inline), complete/cancel/reopen flows, visits list filters + pagination, timeline encounter item, Arabic rendering.
- **SC-004**: A doctor can go from *Start visit* to *Complete visit* with one diagnosis and one procedure in under 2 minutes of UI interaction; every encounter screen loads with a single detail request.

## Assumptions

- `service_id` on a procedure is optional in this feature (standalone procedures are allowed by §21 Treatment Plan edge case 3 and no catalogue UI exists before 013); when present, name and unit price default from the service and may be overridden. 013 may tighten this.
- "Only Admin" in rule 9 / edge case 2 maps to roles holding `encounters:update` with full (non-`own`) scope — Owner and Admin in the default matrix.
- `own` scope for assistants means encounters where they are the provider; since assistants are normally not providers they see none until a custom role widens the grant — this follows the §20 matrix literally.
- Encounter numbers are per organisation (like patient numbers) with a fixed `ENC-` prefix; no prefix setting is added.
- Cancelling an encounter is the only way to "delete" it (medical records are never hard-deleted); procedures are cancelled, not deleted; diagnoses are soft-deleted.
- Follow-up scheduling in this feature means recording the follow-up decision/date/notes and offering a *Book follow-up* shortcut that opens the existing booking dialog with the patient and date preselected; no automatic booking.
- Dental chart updates (rule "Perform Procedures (updates Dental Chart if dental)"), planned-procedure completion (rule 7) and document attachment are wired by 010, 011 and 014 through the procedure and encounter records created here.
