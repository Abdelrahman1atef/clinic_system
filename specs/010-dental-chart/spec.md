# Feature Specification: Dental Chart (Odontogram)

**Feature Branch**: `010-dental-chart`

**Created**: 2026-09-23

**Status**: Implemented and merged (analysis fixes applied 2026-09-23; MVP spec amended to v1.1 for §10). Amended by clarification 2026-09-23: FR-024 (tooth-drawing surface picker) and FR-025 (edit condition) implemented and merged 2026-09-23 (tasks T050–T062).

**Input**: User description: "Dental module — implements Spec §10 Module 6 (DentalChart, ToothRecord, ToothCondition, ToothProcedure entities; Universal tooth numbering with optional FDI mapping; tooth surfaces M/O/D/B/L/I; business rules 1–7; all dental endpoints) as a plugin on the core clinical engine from §9; covers phases.md Phase 3 "Dental Chart backend", "Dental Chart UI (Odontogram)" and "Tooth conditions & procedures". Auto-create the chart with 32 present teeth on the first dental encounter, link dental procedures to teeth, and render an interactive odontogram in the patient profile."

**Spec sections implemented**: §10 Module 6 — DentalChart, ToothRecord, ToothCondition and ToothProcedure entities, the tooth-numbering and tooth-surface constants, business rules 1–7 and every endpoint listed in §10 (`/patients/:id/dental-chart` GET/POST, `/dental-charts/:id` PUT, `/dental-charts/:id/teeth` GET, `/teeth/:id` PUT, `/teeth/:id/conditions` POST, `/tooth-conditions/:id` PUT, `/teeth/:id/procedures` GET); §4 relations (Patient 1:1 DentalChart 1:N ToothRecord 1:N ToothCondition / ToothProcedure); §7 patient-profile "Dental Chart (if dental patient)" section; §9 flow step "Perform Procedures (updates Dental Chart if dental)"; §18 "Dental Chart Update" step of the primary workflow; §19 unique index `tooth_records (dental_chart_id, tooth_number)`; §20 Dental Chart rows (Read: Owner/Admin/Doctor/Assistant; Write: Owner/Admin/Doctor); §22 acceptance item 12 "Doctor views/updates dental chart" and the "Dental" acceptance row.

**phases.md items covered**: Phase 3 "Dental Chart backend", "Dental Chart UI (Odontogram)", "Tooth conditions & procedures". Retires the 009 hand-off note "dental chart updates from procedures (010)".

**Deferred to later features**: planned procedures on teeth and treatment-plan status (011), X-ray documents tagged with a tooth (012), invoice line items per tooth (013), dental items on the unified patient timeline beyond the existing procedure entries (not required by §7/§10).

## Clarifications

### Session 2026-09-23

- Q: When a doctor adds a condition, what should the surface picker look like? → A: The tooth's real crown (the same anatomical shape as on the odontogram), enlarged, with clickable zones clipped to its outline and the surface letter on each zone (full name on hover).
- Q: In the enlarged tooth drawing, should M and D sit on the same sides as the tooth appears on the chart, or always in a fixed position? → A: Match the chart — M faces the midline as the tooth is shown on the odontogram (flipping between the patient's right- and left-hand teeth); B (cheek side) on top, L (tongue side) at the bottom.
- Q: How should the doctor record a condition that affects the whole tooth rather than specific surfaces? → A: An explicit *Whole tooth* toggle next to the drawing — on whenever no zone is selected (the default) and the whole crown is highlighted; picking a zone switches it off; switching it on clears the zones. The stored value stays an empty surface list.
- Q: Besides *Add condition*, where else should the tooth-drawing surface picker be used? → A: Everywhere surfaces are picked — adding a condition, the encounter procedure form (once a valid tooth number is entered), and a new *Edit* action on each condition in the tooth panel (surfaces, severity, description).
- Q: While picking surfaces, should the drawing also show the tooth's current open conditions? → A: Yes — existing active/monitoring conditions appear as a faint red/amber tint (the chart's colours) beneath the current selection, which is drawn clearly on top.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The doctor sees the patient's odontogram (Priority: P1)

On the patient profile, a *Dental chart* section renders an odontogram: every tooth of the chart in its anatomical position (upper and lower arch, patient's right on the viewer's left), each showing its status (present, missing, implant, impacted, unerupted), its active conditions coloured by surface, and a marker when procedures have been performed on it. The chart is created automatically the first time the patient has a dental encounter; a doctor can also initialise it by hand for a patient who has none yet.

**Why this priority**: the odontogram is the dental clinic's primary clinical view; everything else in this feature writes into it.

**Independent Test**: open an encounter for a patient with no chart; confirm a chart now exists with one "present" record per tooth of the right dentition; open the patient profile and see the full odontogram.

**Acceptance Scenarios**:

1. **Given** a patient aged 12 or over (or with no date of birth) who has never had a dental chart, **When** a provider opens their first encounter, **Then** a dental chart of type *adult* is created with 32 tooth records numbered 1–32, all *present* (rules 1–3).
2. **Given** a patient under 12 who has never had a chart, **When** the chart is created, **Then** its type is *child* and it holds the 20 deciduous teeth, all *present*.
3. **Given** a patient who already has a chart, **When** another encounter is opened, **Then** no second chart is created (one chart per patient).
4. **Given** a patient with no chart, **When** a user with dental-chart write access initialises it from the profile (optionally choosing the chart type), **Then** the chart is created exactly as in scenarios 1–2; initialising a patient who already has a chart returns a conflict naming the existing chart.
5. **Given** a patient with a chart, **When** a user with dental-chart read access opens the profile, **Then** the odontogram renders every tooth with its status, active conditions per surface and a performed-procedure marker, in both English and Arabic (Arabic mirrors the page chrome but never the tooth layout — the patient's right always stays on the viewer's left).
6. **Given** a patient with no chart, **When** the profile is opened, **Then** the dental section shows an empty state with an *Initialise chart* action for users who may write, and a plain notice for read-only users.
7. **Given** a receptionist or accountant, **When** they request any dental chart data, **Then** access is refused and the profile does not show the dental section (§20).

---

### User Story 2 - The doctor records tooth status and conditions (Priority: P1)

Selecting a tooth opens its detail panel: status, notes, the list of conditions (active, monitoring, treated) and the procedure history. The doctor changes the tooth status (e.g. *missing* after an extraction elsewhere) and records a condition — type (caries, fracture, abscess, periodontitis, erosion, other), affected surfaces, severity, description — optionally tied to the current encounter. Conditions later move to *monitoring* or *treated*; treated conditions record when they were resolved.

**Why this priority**: charting findings is the second half of the dental examination and the input that drives treatment decisions.

**Independent Test**: on an existing chart, mark tooth 30 as missing, add a moderate caries on surfaces M and O of tooth 14 within an encounter, then mark it treated; confirm the odontogram and the tooth panel reflect each change.

**Acceptance Scenarios**:

1. **Given** a tooth record, **When** a doctor changes its status to *missing* with a note, **Then** the change is saved, audited, and the odontogram shows the tooth as missing.
2. **Given** a tooth record, **When** a doctor adds a condition `{ caries, surfaces [M, O], severity moderate }` by clicking the M and O zones on the tooth drawing (FR-024), **Then** it is stored with status *active* and the diagnosis time set to now; the odontogram highlights surfaces M and O of that tooth.
3. **Given** a condition added from inside an open encounter for the same patient, **Then** it is linked to that encounter; a condition may also be added outside any encounter (the chart is a living document, rule 6).
4. **Given** an encounter that belongs to another patient, is completed or is cancelled, **When** a condition is linked to it, **Then** it is refused with a translated message.
5. **Given** an active condition, **When** its status is changed to *treated*, **Then** the resolved time is set; changing it back to *active* or *monitoring* clears the resolved time.
6. **Given** a surface outside M/O/D/B/L/I, a surface that does not exist on that tooth (incisal on a molar, occlusal on an incisor), an unknown condition type or an unknown severity, **Then** the request is refused with field errors.
7. **Given** an assistant, **When** they try to change a tooth or a condition, **Then** access is refused (read-only per §20); a doctor may chart any patient's teeth (the Dental Chart row carries no own-records qualifier).
8. **Given** any tooth-status or condition change, **Then** it appears in the audit log with before/after values.
9. **Given** a recorded condition, **When** a doctor edits it from the tooth panel, **Then** its surfaces (picked on the tooth drawing), severity and description can be changed and the odontogram updates; its type, tooth and encounter cannot.

---

### User Story 3 - Procedures recorded on a visit land on the tooth (Priority: P1)

When the doctor records a procedure in an encounter and names a tooth (and optionally surfaces, material and shade), the procedure appears in that tooth's history and on the odontogram. While recording it, the doctor can tick the tooth's open (active or monitoring) conditions that this procedure treats, and they become *treated*. Changing the procedure's tooth moves it; cancelling the procedure marks it cancelled in the tooth history.

**Why this priority**: this is the link between the core clinical engine and the dental plugin (rule 4) and the reason the chart stays current without double entry.

**Independent Test**: in an open encounter, record "Composite filling" on tooth 14, surfaces M/O, material "composite", shade "A2", resolving the caries from story 2; confirm the tooth history lists it, the caries is treated, and cancelling the procedure shows it as cancelled in the history.

**Acceptance Scenarios**:

1. **Given** an open encounter for a patient with a chart, **When** a procedure is recorded with a tooth number, **Then** a tooth-procedure entry is created on that tooth carrying the surfaces, material, shade and notes, with the performed time of the procedure (rule 4).
2. **Given** a patient with no chart, **When** a procedure with a tooth number is recorded, **Then** the chart is created first (as in story 1) and the entry is attached to it.
3. **Given** the procedure names a tooth of the other dentition (a deciduous tooth on an adult chart or the reverse — mixed dentition), **Then** the tooth record is added to the chart on demand with status *present* and the entry is attached to it; nothing is lost.
4. **Given** active or monitoring conditions on the tooth, **When** the procedure is recorded with some of them selected as resolved, **Then** those conditions become *treated* with the resolved time set (rule 5); conditions of other teeth, of other patients, or already treated cannot be selected.
5. **Given** a recorded procedure, **When** its tooth number is changed, **Then** its tooth-procedure entry moves to the new tooth; **when** its tooth number is cleared, **then** the entry is removed from the tooth history.
6. **Given** a recorded procedure, **When** it is cancelled, **Then** the tooth history keeps it, marked cancelled, and the odontogram marker ignores it; conditions it resolved are not reopened automatically.
7. **Given** a tooth, **When** its procedure history is requested, **Then** entries are returned newest first with the procedure name, status, encounter number, provider, date, surfaces, material and shade.
8. **Given** a procedure without a tooth number, **Then** the dental chart is untouched.

---

### User Story 4 - Chart settings and numbering display (Priority: P3)

The doctor can edit the chart's general dental notes and switch its type (adult ↔ child) as the patient grows. The odontogram can show tooth labels in Universal numbering (1–32, A–T) or FDI numbering (11–48, 51–85); tooth data carries both.

**Why this priority**: useful refinements; the chart is fully usable with the defaults.

**Independent Test**: edit chart notes; switch a child chart to adult and confirm the 32 permanent teeth are added while the deciduous records and their history remain; toggle the label mode.

**Acceptance Scenarios**:

1. **Given** a chart, **When** its notes are updated, **Then** they are saved, audited and the chart's last-updated time moves.
2. **Given** a child chart, **When** its type is changed to adult, **Then** any missing permanent tooth records (1–32) are added as *present*; existing deciduous records and all their conditions and procedures are kept and remain viewable.
3. **Given** the odontogram, **When** the viewer switches between Universal and FDI labels, **Then** every tooth relabels without reloading and the choice is remembered on that device.
4. **Given** any change to a tooth, condition or tooth procedure, **Then** the chart's last-updated time reflects it.

### Edge Cases

- **Chart creation race**: two encounters for the same chart-less patient opened at the same moment — exactly one chart and one set of tooth records must result.
- **Tooth numbers**: valid numbers are 1–32 (permanent) and the deciduous set 51–55, 61–65, 71–75, 81–85; anything else (e.g. 56, 60, 86) is refused on procedures and conditions.
- **Status vs. history**: marking a tooth *missing* keeps its conditions and procedures; recording a procedure on a missing tooth (e.g. implant placement) is allowed.
- **Encounter reopened/cancelled (009)**: a cancelled encounter's tooth procedures stay in history with the procedures' own status; reopening an encounter changes nothing on the chart.
- **Inactive / soft-deleted patient**: the chart stays readable to authorised roles; new writes are refused like other clinical writes for inactive patients. Exception: a procedure recorded on an encounter that was already open when the patient became inactive (009 allows it) still lands in the tooth history — a performed procedure is never dropped — but it cannot resolve conditions (`dental.resolves_condition_ids` is refused as a conflict).
- **Scoping**: charts, teeth and conditions of another organisation are never readable or writable (not-found, not forbidden).
- **Deleted condition entered in error**: there is no delete in the §10 endpoints; the doctor corrects the condition's fields or sets it to *treated*/*monitoring* (see Assumptions).
- **Surfaces**: duplicate surfaces in one request are collapsed; an empty surface list means the whole tooth, which every surface picker shows explicitly as the *Whole tooth* toggle (FR-024).

## Requirements *(mandatory)*

### Functional Requirements

**Chart lifecycle**

- **FR-001**: The system MUST keep at most one dental chart per patient, with a type (adult/child), optional general notes, a created time and a last-updated time.
- **FR-002**: The system MUST create the patient's chart automatically when their first encounter is opened, and when the first tooth-linked procedure is recorded for a patient who has none (rule 1).
- **FR-003**: The chart type MUST default to *adult* when the patient is aged 12 or over on the creation date or has no date of birth, and *child* otherwise (rule 2); a user initialising the chart by hand MAY choose the type.
- **FR-004**: On creation the system MUST create one tooth record per tooth of the chart's dentition — 32 permanent (1–32) or 20 deciduous (51–55, 61–65, 71–75, 81–85) — each with status *present* (rule 3), and tooth numbers MUST be unique within a chart.
- **FR-005**: Users with dental-chart write access MUST be able to initialise a chart for a patient who has none; a second initialisation MUST be refused as a conflict identifying the existing chart.
- **FR-006**: Users with dental-chart write access MUST be able to update the chart's notes and type; switching type MUST add the missing tooth records of the new dentition and MUST NOT remove any existing record or its history.

**Teeth and conditions**

- **FR-007**: Authorised users MUST be able to list all tooth records of a chart, each with its status, notes, active and historical conditions, and a count/marker of performed procedures, plus its FDI equivalent number and Universal label.
- **FR-008**: Users with write access MUST be able to update a tooth's status (present, missing, implant, impacted, unerupted) and notes.
- **FR-009**: Users with write access MUST be able to add a condition to a tooth with a type (caries, fracture, abscess, periodontitis, erosion, other), optional surfaces, a severity (mild, moderate, severe), an optional description and an optional encounter; the condition starts *active* with the diagnosis time set to now.
- **FR-010**: A condition's encounter, when given, MUST belong to the same patient and MUST be in progress; otherwise the request is refused.
- **FR-011**: Users with write access MUST be able to update a condition's surfaces, severity, description and status (active, monitoring, treated); setting *treated* MUST stamp the resolved time and leaving *treated* MUST clear it.
- **FR-012**: Surfaces MUST be limited to M, O, D, B, L, I, and MUST be valid for the tooth: incisal only on incisors and canines, occlusal only on premolars and molars (and deciduous molars).

**Procedures on teeth**

- **FR-013**: Whenever an encounter procedure is recorded or updated with a tooth number, the system MUST create or maintain exactly one tooth-procedure entry linking that procedure to the tooth, carrying surfaces, material, shade and notes (rule 4).
- **FR-014**: The encounter procedure form MUST let the doctor enter material and shade when a tooth is chosen, and select any of that tooth's not-yet-treated (active or monitoring) conditions as resolved by the procedure; selected conditions MUST become *treated* (rule 5).
- **FR-015**: Changing a procedure's tooth number MUST move its tooth-procedure entry; clearing it MUST remove the entry; cancelling the procedure MUST keep the entry and show it as cancelled.
- **FR-016**: A tooth number not yet on the chart (other dentition) MUST cause the tooth record to be added on demand with status *present*.
- **FR-017**: Authorised users MUST be able to read a tooth's procedure history, newest first, with procedure name, status, encounter number, provider, date, surfaces, material and shade.

**Access, audit, UI**

- **FR-018**: Access MUST follow §20: read for Owner, Admin, Doctor, Assistant; write for Owner, Admin, Doctor; Receptionist and Accountant have no access. Records of other organisations MUST be invisible.
- **FR-019**: Every chart, tooth, condition and tooth-procedure write MUST be audited with before/after values.
- **FR-020**: The patient profile MUST include a dental chart section with an interactive odontogram (tooth status, per-surface active conditions, procedure markers), a tooth detail panel for viewing and (for writers) editing, and an empty state with an *Initialise chart* action; the encounter screen MUST offer access to the patient's odontogram.
- **FR-021**: The odontogram MUST offer Universal and FDI label modes, remembered per device.
- **FR-022**: All new user-facing text MUST be available in English and Arabic; the tooth layout MUST keep anatomical orientation in both directions.
- **FR-023**: The chart's last-updated time MUST move on any change to the chart, its teeth, conditions or tooth procedures.
- **FR-024**: Every form where surfaces are picked — adding a condition, editing a condition (FR-025) and recording an encounter procedure on a tooth (FR-014, shown once a valid tooth number is entered) — MUST let the doctor pick surfaces on an enlarged drawing of the selected tooth's crown — the same anatomical shape used on the odontogram — split into clickable zones, one per surface valid for that tooth (FR-012), each labelled with its surface letter (full name on hover); a click toggles the zone and selected zones are highlighted. The drawing is shown upright — B (cheek side) on top, L (tongue side) at the bottom — with M facing the midline exactly as the tooth appears on the odontogram (M on the right for the patient's right-hand teeth, on the left for the left-hand teeth), in both languages. A *Whole tooth* toggle beside the drawing is on whenever no zone is selected (the default) and then highlights the entire crown; picking a zone switches it off, and switching it on clears every zone — saving with it on stores an empty surface list. Beneath the selection, the drawing shows the tooth's other open (active/monitoring) conditions as a faint tint in the odontogram's colours (red/amber); the current selection is drawn distinctly on top, and when editing a condition that condition itself is shown only as the selection.
- **FR-025**: For writers, the tooth panel MUST offer an *Edit* action on each condition that changes its surfaces (with the FR-024 picker), severity and description (FR-011); the condition's type, tooth and encounter stay unchanged, and its status keeps its own inline control.

### Key Entities *(include if feature involves data)*

- **Dental Chart**: the patient's single living dental record — type (adult/child), general notes, last-updated time. Belongs to one patient; owns its tooth records.
- **Tooth Record**: one tooth on a chart — number (1–32 permanent, 51–85 deciduous set), status, notes. Unique per chart and number; owns conditions and tooth procedures.
- **Tooth Condition**: a finding on a tooth — type, affected surfaces, severity, description, status (active/monitoring/treated), diagnosed time, resolved time, optional encounter in which it was found.
- **Tooth Procedure**: the dental extension of a core encounter procedure — which tooth, surfaces treated, material, shade, notes, performed time; exactly one per tooth-linked procedure.
- **Procedure** (existing, §9): the core clinical record; its tooth number and surfaces drive the tooth-procedure entry.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of patients have a complete dental chart (32 or 20 tooth records) the moment their first encounter is opened, with no duplicate charts even under concurrent encounter creation.
- **SC-002**: A doctor can record a tooth condition (select tooth → enter condition → save) in under 30 seconds and see it on the odontogram immediately.
- **SC-003**: 100% of procedures recorded with a tooth number appear in that tooth's history without any second entry by the doctor.
- **SC-004**: The full odontogram of a patient with a year of history (e.g. 50 conditions, 50 procedures) is visible within 2 seconds of opening the dental section.
- **SC-005**: Every role in §20 gets exactly the allowed dental access — verified by replaying the Dental Chart rows for all six roles.
- **SC-006**: Every dental write is traceable in the audit log with its before/after values.
- **SC-007**: The dental section is fully usable in Arabic and English with no untranslated text.

## Assumptions

- **"Dental encounter" = any encounter.** The MVP organisation is a single-specialty dental clinic, so every encounter counts as dental for rule 1. A per-encounter or per-service specialty switch is deferred until multi-specialty support.
- **Deciduous numbering.** §10 stores tooth numbers as integers and names the child range 51–85, which is the FDI deciduous set; the system stores deciduous teeth as 51–55/61–65/71–75/81–85 (the same range the 009 procedure validator already accepts) and displays Universal letters A–T in Universal mode. Permanent teeth are stored as Universal 1–32 and displayed as FDI 11–48 in FDI mode.
- **Age threshold.** "Aged ≥ 12" is evaluated on the chart creation date; a patient without a date of birth gets an adult chart. The chart type is not changed automatically as the patient ages.
- **No condition delete.** §10 lists no delete endpoint for conditions or tooth records; corrections are made by editing. A condition's tooth cannot be changed — the doctor treats/monitors it and records a new one.
- **Resolving conditions** is an explicit choice by the doctor when recording the procedure (or later by editing the condition), never inferred automatically from procedure type.
- **Cancelling a procedure** does not reopen conditions it resolved; the doctor reopens them by hand if needed.
- **Tooth procedures are created only through encounter procedures** (§10 rule 4); there is no standalone tooth-procedure write endpoint. Material and shade are captured with the procedure.
- **Encounter-linked conditions** require an in-progress encounter of the same patient; conditions outside an encounter are allowed.
- **Existing patients**: no backfill job is required; charts are created on each patient's next encounter, next tooth-linked procedure, or manual initialisation.
- **Dependencies**: 009 encounters/procedures (tooth number and surface fields already exist), 003 RBAC `dental_chart:read/write` grants (already in the permission catalogue), 004 audit pipeline, 008 patient profile.
