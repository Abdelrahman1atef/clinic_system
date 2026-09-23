# Feature Specification: Dental Chart (Odontogram)

**Feature Branch**: `010-dental-chart`

**Created**: 2026-09-23

**Status**: Implemented and merged (analysis fixes applied 2026-09-23; MVP spec amended to v1.1 for §10). Amended by clarification 2026-09-23: FR-024 (tooth-drawing surface picker) and FR-025 (edit condition) implemented and merged 2026-09-23 (tasks T050–T062). **Amendment A** (2026-09-23, MVP spec v1.2 — chart quick wins): FR-026–FR-031, User Stories 5–6 — implemented and merged 2026-09-23 (tasks T063–T090). **Amendment B** (2026-09-23, MVP spec v1.2 — procedure kinds drawn on the chart): FR-032–FR-040, User Stories 7–9 — specified and planned 2026-09-23 (plan.md § Amendment B, research R26–R35).

**Input**: User description: "Dental module — implements Spec §10 Module 6 (DentalChart, ToothRecord, ToothCondition, ToothProcedure entities; Universal tooth numbering with optional FDI mapping; tooth surfaces M/O/D/B/L/I; business rules 1–7; all dental endpoints) as a plugin on the core clinical engine from §9; covers phases.md Phase 3 "Dental Chart backend", "Dental Chart UI (Odontogram)" and "Tooth conditions & procedures". Auto-create the chart with 32 present teeth on the first dental encounter, link dental procedures to teeth, and render an interactive odontogram in the patient profile."

**Spec sections implemented**: §10 Module 6 — DentalChart, ToothRecord, ToothCondition and ToothProcedure entities, the tooth-numbering and tooth-surface constants, business rules 1–7 and every endpoint listed in §10 (`/patients/:id/dental-chart` GET/POST, `/dental-charts/:id` PUT, `/dental-charts/:id/teeth` GET, `/teeth/:id` PUT, `/teeth/:id/conditions` POST, `/tooth-conditions/:id` PUT, `/teeth/:id/procedures` GET); §4 relations (Patient 1:1 DentalChart 1:N ToothRecord 1:N ToothCondition / ToothProcedure); §7 patient-profile "Dental Chart (if dental patient)" section; §9 flow step "Perform Procedures (updates Dental Chart if dental)"; §18 "Dental Chart Update" step of the primary workflow; §19 unique index `tooth_records (dental_chart_id, tooth_number)`; §20 Dental Chart rows (Read: Owner/Admin/Doctor/Assistant; Write: Owner/Admin/Doctor); §22 acceptance item 12 "Doctor views/updates dental chart" and the "Dental" acceptance row. *Amendment A (MVP spec v1.2)*: §10 Palmer display note, the extended `ToothConditionType` values, rule 9 and `POST /dental-charts/:id/conditions/bulk`. *Amendment B (MVP spec v1.2)*: §10 Dental Procedure Kinds constants, `ToothProcedure.kind`, the `dental.kind` field of the encounter procedure write, rule 7 (existing work drawn by kind, cancelled procedures not drawn) and rule 8 (extraction → missing, implant → implant); §12 `Service.dental_kind` on the read-only service catalogue.

**phases.md items covered**: Phase 3 "Dental Chart backend", "Dental Chart UI (Odontogram)", "Tooth conditions & procedures". Retires the 009 hand-off note "dental chart updates from procedures (010)". *Amendment A* and *Amendment B*: extensions of "Dental Chart UI (Odontogram)" and "Tooth conditions & procedures".

**Deferred to later features**: planned procedures on teeth and treatment-plan status (011), X-ray documents tagged with a tooth (012), invoice line items per tooth (013), dental items on the unified patient timeline beyond the existing procedure entries (not required by §7/§10). *Amendment B*: *planned* work drawn on the chart (§11 rule 11, `PlannedProcedure.dental_kind`) arrives with 011; editing a service's dental kind arrives with the service-catalogue writes of 013.

## Clarifications

### Session 2026-09-23

- Q: When a doctor adds a condition, what should the surface picker look like? → A: The tooth's real crown (the same anatomical shape as on the odontogram), enlarged, with clickable zones clipped to its outline and the surface letter on each zone (full name on hover).
- Q: In the enlarged tooth drawing, should M and D sit on the same sides as the tooth appears on the chart, or always in a fixed position? → A: Match the chart — M faces the midline as the tooth is shown on the odontogram (flipping between the patient's right- and left-hand teeth); B (cheek side) on top, L (tongue side) at the bottom.
- Q: How should the doctor record a condition that affects the whole tooth rather than specific surfaces? → A: An explicit *Whole tooth* toggle next to the drawing — on whenever no zone is selected (the default) and the whole crown is highlighted; picking a zone switches it off; switching it on clears the zones. The stored value stays an empty surface list.
- Q: Besides *Add condition*, where else should the tooth-drawing surface picker be used? → A: Everywhere surfaces are picked — adding a condition, the encounter procedure form (once a valid tooth number is entered), and a new *Edit* action on each condition in the tooth panel (surfaces, severity, description).
- Q: While picking surfaces, should the drawing also show the tooth's current open conditions? → A: Yes — existing active/monitoring conditions appear as a faint red/amber tint (the chart's colours) beneath the current selection, which is drawn clearly on top.

### Amendment A — 2026-09-23 (owner review of `ZoliQua/React-Advanced-Odontogram`)

- Q: Embed the React-Advanced-Odontogram package? → A: No — its engine keeps a single page-wide chart snapshot and its own styling/translations, which conflict with our audited per-condition data and the design-system and i18n rules. We adopt its ideas instead: Palmer numbering, a whole-mouth summary, selection filters with multi-select, and a richer clinical vocabulary.
- Q: Which condition types are added? → A: The MVP spec v1.2 set — pulpitis, pulp necrosis, periapical lesion, root caries, attrition, abrasion, abfraction, calculus, discoloration, resorption, retained root.
- Q: How are surfaces handled when one condition is added to several teeth? → A: Whole tooth only — surfaces differ between tooth types, so the bulk action stores an empty surface list (§10 rule 9); the doctor refines individual teeth afterwards with *Edit* (FR-025).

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
3. **Given** the odontogram, **When** the viewer switches between Universal, FDI and Palmer labels (FR-026), **Then** every tooth relabels without reloading and the choice is remembered on that device.
4. **Given** any change to a tooth, condition or tooth procedure, **Then** the chart's last-updated time reflects it.

---

### User Story 5 - The doctor charts one finding on several teeth at once (Priority: P2) — *Amendment A*

Findings such as calculus, attrition or discoloration usually affect a whole region. The doctor selects several teeth on the odontogram — holding Ctrl (Cmd on a Mac) while clicking, or with quick filters (upper, lower, each quadrant, anterior, posterior) — and uses *Add condition to selected* to record one whole-tooth condition on all of them in a single step.

**Why this priority**: removes the most repetitive charting task (the same finding tooth by tooth) without changing how single-tooth charting works.

**Independent Test**: on an adult chart, press the *Lower* and *Anterior* filters, add "calculus, mild" to the selection inside an encounter, and confirm all six lower anterior teeth now carry an active calculus condition linked to the encounter, each with its own audit entry.

**Acceptance Scenarios**:

1. **Given** the odontogram, **When** the doctor clicks a tooth without a modifier, **Then** only that tooth is selected and its detail panel opens (unchanged behaviour); **when** they Ctrl/Cmd-click (or press Ctrl/Cmd+Enter / Ctrl/Cmd+Space on a focused tooth) further teeth, **Then** each toggles in or out of the selection and the chart shows every selected tooth as selected.
2. **Given** the odontogram, **When** the doctor presses a quick filter (upper, lower, upper-right, upper-left, lower-left, lower-right, anterior, posterior), **Then** the selection becomes every non-missing tooth of the chart in that region (both dentitions on a mixed chart); pressing a second filter narrows to the teeth in both (e.g. upper + anterior = the upper anterior teeth); *Clear* empties the selection.
3. **Given** two or more selected teeth, **Then** the tooth panel is replaced by a selection card naming the selected teeth (in the current label mode) and, for writers, an *Add condition to selected* action.
4. **Given** the selection card, **When** the doctor adds a condition (type, severity, description, optionally within the open encounter), **Then** every selected tooth gets one active whole-tooth condition, the odontogram updates, the selection clears, and each condition appears in the audit log individually.
5. **Given** a bulk request in which any tooth does not belong to the chart, the encounter is not an in-progress encounter of the same patient, or the patient is inactive, **Then** the whole request is refused and no condition is created (all-or-nothing, §10 rule 9).
6. **Given** an assistant, **When** they select several teeth, **Then** they see the selection card without the add action, and the bulk request is refused if sent directly.

---

### User Story 6 - The doctor sees a whole-mouth summary (Priority: P3) — *Amendment A*

Above the tooth panel, a compact summary tells the doctor at a glance how many teeth are present, missing, implants, impacted/unerupted, how many teeth carry open findings, and which finding types are open on how many teeth — without opening each tooth.

**Why this priority**: a convenience for the examination and for explaining the chart to the patient; the chart is fully usable without it.

**Independent Test**: on a chart with 2 missing teeth, 1 implant and active caries on 3 teeth, confirm the summary shows present 29, missing 2, implants 1, teeth with open findings 3, caries 3; mark one caries treated and see the counts update without a reload.

**Acceptance Scenarios**:

1. **Given** a chart, **Then** the summary shows counts of present, missing, implant and impacted/unerupted teeth, teeth with at least one open (active or monitoring) condition, and — per condition type that is open on at least one tooth — the number of teeth carrying it.
2. **Given** any change to a tooth status or condition in the dental section, **Then** the summary reflects it immediately.
3. **Given** a chart with no open conditions, **Then** the finding-type part of the summary states that there are no open findings.

---

### User Story 7 - The doctor records what was done to the tooth (Priority: P2) — *Amendment B*

When recording a procedure on a tooth, the doctor also states what kind of work it is — filling, sealant, crown, veneer, inlay/onlay, root canal, post & core, extraction, implant, bridge abutment, bridge pontic, scaling or other. The kind is pre-filled from the chosen service (the composite-filling service pre-fills *filling*), so for catalogue services the doctor normally changes nothing.

**Why this priority**: the kind is what lets the chart draw the work (story 8) and keep the tooth status current (story 9); pre-filling keeps the extra effort at zero for catalogue services.

**Independent Test**: in an open encounter, pick the "Composite filling" service and enter tooth 14 → the kind shows *filling*; switch to the crown service → *crown*; save; the tooth's procedure history shows the kind.

**Acceptance Scenarios**:

1. **Given** the encounter procedure form, **When** a valid tooth number is entered, **Then** a kind picker with the 13 kinds appears beside material and shade; with no tooth number it is hidden and no kind is stored.
2. **Given** a service that has a dental kind, **When** the doctor chooses it, **Then** the kind is pre-filled with it (the same way name and price are pre-filled); a service without a kind pre-fills *other*; the doctor may change the kind before saving.
3. **Given** a procedure saved on a tooth, **Then** its tooth-procedure entry carries the kind; a procedure recorded without a chosen kind takes its service's kind, else *other*.
4. **Given** a saved procedure, **When** the doctor edits it and changes the kind, **Then** the entry's kind changes; an edit that does not touch the kind keeps it.
5. **Given** the default service catalogue, **Then** the scaling, composite-filling, both root-canal and both extraction services carry their kinds, the consultation and X-ray services carry none, and crown, bridge-unit, implant and fissure-sealant services are available with their kinds.
6. **Given** a tooth's procedure history, **Then** every entry shows its kind, in English and Arabic.
7. **Given** tooth procedures recorded before this amendment, **Then** each shows the kind of its service where that service now has one, else *other*.

---

### User Story 8 - Existing work is drawn on the odontogram (Priority: P2) — *Amendment B*

The odontogram shows the patient's existing dental work by kind — fillings on the treated surfaces, crowns as a ring around the tooth, veneers as an arc on the cheek side, root canals as a mark in the pulp, pontics, and the connectors that join the units of a bridge — so the doctor reads the mouth at a glance instead of opening each tooth. A legend explains each style, hovering a tooth lists its work, and the summary counts the teeth per kind.

**Why this priority**: today every procedure shows the same marker, so a filling, a crown and a root canal look identical; drawing by kind is what turns the chart into a clinical picture.

**Independent Test**: record a composite filling on tooth 14 (M, O), a crown on 3, a root canal on 19, a veneer on 8, and a bridge of 29 (abutment), 30 (pontic, tooth missing) and 31 (abutment); open the chart and confirm each style, the connectors 29–30 and 30–31, the legend, the tooltip on tooth 3 and the summary counts.

**Acceptance Scenarios**:

1. **Given** a tooth with a non-cancelled filling, sealant or inlay/onlay, **Then** its treated surfaces are filled in the restoration style (the whole crown when no surfaces were recorded).
2. **Given** a crown, an implant or a bridge abutment on a tooth, **Then** a ring is drawn around its crown; a bridge pontic draws a solid pontic (the crown silhouette, even on a missing tooth) with the same crown ring; a veneer draws an arc on the buccal (cheek) side; a root canal or a post & core draws a mark in the centre of the crown.
3. **Given** two neighbouring teeth of the same arch and dentition that both carry a bridge kind (abutment or pontic), **Then** a connector joins them; teeth that are not neighbours, or belong to different arches, are never joined.
4. **Given** a cancelled procedure, or one whose tooth number was cleared, **Then** nothing is drawn for it.
5. **Given** a tooth with both existing work and an open condition, **Then** both remain visible, the condition's colour on top.
6. **Given** a tooth whose only work is of kind extraction, scaling or other, **Then** it keeps the generic performed-procedure marker (an extracted tooth also shows as missing, story 9).
7. **Given** the legend, **Then** it explains every drawing style; hovering or focusing a tooth lists its existing work by kind.
8. **Given** the summary, **Then** for each drawn kind present on at least one tooth it shows the number of teeth carrying it.
9. **Given** Arabic, **Then** every kind name and legend entry is translated and the drawing is not mirrored.

---

### User Story 9 - Extractions and implants update the tooth status (Priority: P3) — *Amendment B*

When the doctor records an extraction on a tooth, the tooth becomes *missing*; when they record an implant, it becomes *implant* — no second trip to the tooth panel (§10 rule 8).

**Why this priority**: removes a manual follow-up step; the status can always be set by hand.

**Independent Test**: record "Tooth extraction (simple)" on tooth 30 → the odontogram shows tooth 30 missing and the audit log shows the status change; cancel the procedure → the tooth stays missing.

**Acceptance Scenarios**:

1. **Given** a present tooth, **When** a procedure of kind extraction is recorded on it, **Then** its status becomes *missing*; the change is audited with before/after values and moves the chart's last-updated time.
2. **Given** a present or missing tooth, **When** a procedure of kind implant is recorded on it, **Then** its status becomes *implant*, audited the same way.
3. **Given** a saved procedure, **When** it is edited so that its kind becomes extraction or implant, or it moves to another tooth, **Then** the (new) tooth's status follows the same rule; the tooth it left is not changed.
4. **Given** a tooth that already has the resulting status, **Then** nothing changes and no status audit entry is written.
5. **Given** a status set this way, **When** the procedure is later cancelled, re-kinded or moved, **Then** the status is not reverted — the doctor corrects it by hand (mirroring rule 5).
6. **Given** a procedure of any other kind, **Then** the tooth status never changes automatically.

### Edge Cases

- **Chart creation race**: two encounters for the same chart-less patient opened at the same moment — exactly one chart and one set of tooth records must result.
- **Tooth numbers**: valid numbers are 1–32 (permanent) and the deciduous set 51–55, 61–65, 71–75, 81–85; anything else (e.g. 56, 60, 86) is refused on procedures and conditions.
- **Status vs. history**: marking a tooth *missing* keeps its conditions and procedures; recording a procedure on a missing tooth (e.g. implant placement) is allowed.
- **Encounter reopened/cancelled (009)**: a cancelled encounter's tooth procedures stay in history with the procedures' own status; reopening an encounter changes nothing on the chart.
- **Inactive / soft-deleted patient**: the chart stays readable to authorised roles; new writes are refused like other clinical writes for inactive patients. Exception: a procedure recorded on an encounter that was already open when the patient became inactive (009 allows it) still lands in the tooth history — a performed procedure is never dropped — but it cannot resolve conditions (`dental.resolves_condition_ids` is refused as a conflict).
- **Scoping**: charts, teeth and conditions of another organisation are never readable or writable (not-found, not forbidden).
- **Deleted condition entered in error**: there is no delete in the §10 endpoints; the doctor corrects the condition's fields or sets it to *treated*/*monitoring* (see Assumptions).
- **Surfaces**: duplicate surfaces in one request are collapsed; an empty surface list means the whole tooth, which every surface picker shows explicitly as the *Whole tooth* toggle (FR-024).
- **Bulk request shape** (*Amendment A*): duplicate tooth ids are collapsed; an empty list or more ids than teeth a chart can hold (52) is refused with a field error; ids of another chart or organisation refuse the whole request as not-found.
- **Missing teeth in a selection** (*Amendment A*): quick filters never select missing teeth; a missing tooth added to the selection by Ctrl/Cmd-click is accepted (as for a single-tooth condition, e.g. a retained root).
- **Selection vs. reload** (*Amendment A*): the selection is cleared whenever the chart is reloaded or a bulk add succeeds; switching the label mode keeps it.
- **Work on a missing tooth** (*Amendment B*): only a pontic is drawn on a missing tooth; earlier work on a tooth that was later extracted stays in its history but is not drawn.
- **Several procedures on one tooth** (*Amendment B*): all are drawn together (e.g. root canal + post & core + crown → pulp mark and ring); the surfaces of several fillings combine.
- **Bridge shapes** (*Amendment B*): neighbours across the midline (8–9, 24–25, and the deciduous equivalents) are joined; permanent and deciduous teeth are never joined; a gap (a missing tooth without a pontic) breaks the connector.
- **Kind without a tooth** (*Amendment B*): a procedure without a tooth number carries no kind and never touches the chart (unchanged from FR-013).
- **Existing entries** (*Amendment B*): assigning kinds to tooth procedures recorded before the amendment never changes a tooth status — rule 8 applies only to procedures recorded or edited from then on.
- **Inactive patient** (*Amendment B*): a procedure recorded on an encounter that was already open when the patient became inactive still lands with its kind, and rule 8 still applies — it reflects work actually performed.
- **Surfaces by kind** (*Amendment B*): surface validity is unchanged (FR-012) for every kind; surfaces only affect the drawing of filling, sealant and inlay/onlay.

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
- **FR-009**: Users with write access MUST be able to add a condition to a tooth with a type (caries, fracture, abscess, periodontitis, erosion, other, plus the FR-031 types), optional surfaces, a severity (mild, moderate, severe), an optional description and an optional encounter; the condition starts *active* with the diagnosis time set to now.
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
- **FR-021**: The odontogram MUST offer Universal and FDI label modes, remembered per device (Palmer added by FR-026).
- **FR-022**: All new user-facing text MUST be available in English and Arabic; the tooth layout MUST keep anatomical orientation in both directions.
- **FR-023**: The chart's last-updated time MUST move on any change to the chart, its teeth, conditions or tooth procedures.
- **FR-024**: Every form where surfaces are picked — adding a condition, editing a condition (FR-025) and recording an encounter procedure on a tooth (FR-014, shown once a valid tooth number is entered) — MUST let the doctor pick surfaces on an enlarged drawing of the selected tooth's crown — the same anatomical shape used on the odontogram — split into clickable zones, one per surface valid for that tooth (FR-012), each labelled with its surface letter (full name on hover); a click toggles the zone and selected zones are highlighted. The drawing is shown upright — B (cheek side) on top, L (tongue side) at the bottom — with M facing the midline exactly as the tooth appears on the odontogram (M on the right for the patient's right-hand teeth, on the left for the left-hand teeth), in both languages. A *Whole tooth* toggle beside the drawing is on whenever no zone is selected (the default) and then highlights the entire crown; picking a zone switches it off, and switching it on clears every zone — saving with it on stores an empty surface list. Beneath the selection, the drawing shows the tooth's other open (active/monitoring) conditions as a faint tint in the odontogram's colours (red/amber); the current selection is drawn distinctly on top, and when editing a condition that condition itself is shown only as the selection.
- **FR-025**: For writers, the tooth panel MUST offer an *Edit* action on each condition that changes its surfaces (with the FR-024 picker), severity and description (FR-011); the condition's type, tooth and encounter stay unchanged, and its status keeps its own inline control.

**Amendment A — chart quick wins (MVP spec v1.2)**

- **FR-026**: The odontogram MUST offer Palmer (Zsigmondy) notation as a third display-only label mode beside Universal and FDI, remembered per device: each tooth is labelled by its position in the quadrant (1–8 for permanent teeth, A–E for deciduous teeth) with the Palmer quadrant bracket (upper right `6┘`, upper left `└6`, lower right `6┐`, lower left `┌6`). The mode applies to the chart labels, tooltips, the tooth panel title and the selection card. Stored tooth numbers are unchanged.
- **FR-027**: The dental section MUST show a whole-mouth summary derived from the chart's teeth — counts of present, missing, implant and impacted/unerupted teeth; the number of teeth with at least one open (active or monitoring) condition; and, for each condition type open on at least one tooth, the number of teeth carrying it — updated immediately after any tooth or condition change in the section.
- **FR-028**: The odontogram MUST support selecting several teeth: a plain click (or Enter/Space) selects only that tooth; Ctrl/Cmd+click (or Ctrl/Cmd+Enter/Space on a focused tooth) toggles a tooth in or out of the selection. Quick filters — upper, lower, upper-right, upper-left, lower-left, lower-right, anterior (incisors and canines), posterior (premolars and molars) — replace the selection with the chart's non-missing teeth in that region, a second active filter narrows to the intersection, and *Clear* empties it. Every selected tooth MUST be shown as selected.
- **FR-029**: With two or more teeth selected, the tooth panel MUST give way to a selection card listing the selected teeth in the current label mode; writers MUST get an *Add condition to selected* action that records one whole-tooth condition (type, severity, optional description, optionally linked to the open encounter) on every selected tooth; on success the chart and summary refresh and the selection clears.
- **FR-030**: The system MUST accept a bulk condition request for one chart — 1 to 52 distinct teeth of that chart, one condition type, severity, optional description and optional encounter — validated like FR-009/FR-010 (the encounter must be in progress for the same patient; the patient must be active) and applied all-or-nothing; each created condition starts *active* with no surfaces, is audited individually, and moves the chart's last-updated time. Access is dental-chart write (§20).
- **FR-031**: Condition types MUST additionally include pulpitis, pulp necrosis, periapical lesion, root caries, attrition, abrasion, abfraction, calculus, discoloration, resorption and retained root (MVP spec v1.2), available wherever a condition type is chosen or shown, in English and Arabic; they are displayed like existing conditions (surface or whole-tooth colouring by status).

**Amendment B — procedure kinds drawn on the chart (MVP spec v1.2)**

- **FR-032**: Every tooth-procedure entry MUST carry exactly one procedure kind — filling, sealant, crown, veneer, inlay/onlay, root canal, post & core, extraction, implant, bridge abutment, bridge pontic, scaling or other (default *other*); kind names MUST be available in English and Arabic wherever they are shown.
- **FR-033**: When an encounter procedure is recorded with a tooth number, its entry's kind MUST be the kind the doctor chose; if none was chosen, the dental kind of the procedure's service; otherwise *other*. When the procedure is edited, a chosen kind MUST replace the stored one and an edit without a kind MUST keep it; an entry first created by an edit (a tooth number added) follows the recording rule.
- **FR-034**: Services MUST carry an optional dental kind, included in the service list the procedure form uses. The default catalogue MUST map its dental services (scaling → scaling; composite filling → filling; both root-canal treatments → root canal; both extractions → extraction; consultation and X-ray → no kind) and MUST add crown, bridge-unit, implant and fissure-sealant services with the kinds crown, bridge abutment, implant and sealant. Re-running the catalogue set-up MUST fill a missing kind on those default services without overwriting a kind already set and without duplicating services.
- **FR-035**: The encounter procedure form MUST show a kind picker once a valid tooth number is entered (hidden otherwise), pre-filled from the chosen service the same way name and price are (else *other*) and changeable before saving.
- **FR-036**: The chart's tooth data MUST include each tooth's existing work — every non-cancelled tooth procedure still linked to the tooth, with its kind and surfaces — and the tooth's procedure history (FR-017) MUST show each entry's kind.
- **FR-037**: The odontogram MUST draw existing work by kind (§10 rule 7): filling, sealant and inlay/onlay as a fill of the treated surfaces (the whole crown when none were recorded); crown, implant and bridge abutment as a ring around the crown; bridge pontic as a solid pontic silhouette with the same crown ring (MVP §10: "crown ring for crown / implant crown / pontic"); veneer as an arc on the buccal side; root canal and post & core as a mark in the pulp; and a connector between two neighbouring teeth of the same arch and dentition that both carry a bridge kind. Teeth whose only work is extraction, scaling or other keep the generic performed-procedure marker. Existing work MUST use a style distinct from the condition colours, open conditions MUST stay visible on top of it, and on a missing tooth only a pontic is drawn. The legend MUST explain every style and the tooth's tooltip MUST list its existing work by kind; the drawing is never mirrored.
- **FR-038**: The whole-mouth summary (FR-027) MUST additionally show, for each drawn kind (FR-037) present on at least one tooth, the number of teeth carrying it, following the same missing-tooth rule as the drawing.
- **FR-039**: When a procedure of kind extraction lands on a tooth — recorded, or edited so that its kind becomes extraction or its tooth changes — the tooth's status MUST become *missing*; of kind implant, *implant* (§10 rule 8). The status is changed only when it differs, is audited as a tooth change with before/after values, moves the chart's last-updated time, and is never reverted automatically (cancelling, re-kinding or moving the procedure later leaves it). The change follows the procedure write's own authorisation — no separate chart permission is required. No other kind changes a tooth's status.
- **FR-040**: Tooth-procedure entries recorded before this amendment MUST take the dental kind of their procedure's service where that service has one after the FR-034 mapping, else *other*; this one-time update MUST NOT change any tooth status.

### Key Entities *(include if feature involves data)*

- **Dental Chart**: the patient's single living dental record — type (adult/child), general notes, last-updated time. Belongs to one patient; owns its tooth records.
- **Tooth Record**: one tooth on a chart — number (1–32 permanent, 51–85 deciduous set), status, notes. Unique per chart and number; owns conditions and tooth procedures.
- **Tooth Condition**: a finding on a tooth — type (17 types after Amendment A, FR-031), affected surfaces, severity, description, status (active/monitoring/treated), diagnosed time, resolved time, optional encounter in which it was found.
- **Tooth Procedure**: the dental extension of a core encounter procedure — which tooth, kind of work (*Amendment B*, FR-032), surfaces treated, material, shade, notes, performed time; exactly one per tooth-linked procedure.
- **Procedure** (existing, §9): the core clinical record; its tooth number and surfaces drive the tooth-procedure entry.
- **Dental Procedure Kind** (*Amendment B*): the 13-value vocabulary of what was done to a tooth; drives the odontogram drawing, the summary counts and the extraction/implant status rule.
- **Service** (existing, §9/§12 read-only catalogue): name, duration, price, status and — *Amendment B* — an optional dental kind that pre-fills procedures.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of patients have a complete dental chart (32 or 20 tooth records) the moment their first encounter is opened, with no duplicate charts even under concurrent encounter creation.
- **SC-002**: A doctor can record a tooth condition (select tooth → enter condition → save) in under 30 seconds and see it on the odontogram immediately.
- **SC-003**: 100% of procedures recorded with a tooth number appear in that tooth's history without any second entry by the doctor.
- **SC-004**: The full odontogram of a patient with a year of history (e.g. 50 conditions, 50 procedures) is visible within 2 seconds of opening the dental section.
- **SC-005**: Every role in §20 gets exactly the allowed dental access — verified by replaying the Dental Chart rows for all six roles.
- **SC-006**: Every dental write is traceable in the audit log with its before/after values.
- **SC-007**: The dental section is fully usable in Arabic and English with no untranslated text.
- **SC-008** (*Amendment A*): A doctor can record the same finding on a region of 6 teeth in under 20 seconds (select region → add condition → save), against about 3 minutes tooth by tooth.
- **SC-009** (*Amendment A*): A bulk add either creates a condition on every selected tooth or on none — no partial results in any failure case.
- **SC-010** (*Amendment A*): All 52 teeth (32 permanent, 20 deciduous) show the correct Palmer label, and the summary counts match the tooth panel data for every tooth.
- **SC-011** (*Amendment B*): 100% of non-cancelled tooth procedures of a drawn kind appear on the odontogram in their kind's style the next time the chart is opened, with no step beyond the procedure form.
- **SC-012** (*Amendment B*): For every default catalogue service that has a kind, the procedure form pre-fills the right kind every time, so recording a catalogue procedure on a tooth needs no extra input.
- **SC-013** (*Amendment B*): 100% of extraction and implant procedures leave their tooth *missing* / *implant* with exactly one audit entry for the status change, and no procedure of another kind ever changes a tooth status.
- **SC-014** (*Amendment B*): On a chart with existing work of at least 6 kinds, a doctor can name each tooth's work from the chart and legend alone, without opening a tooth panel, and the summary counts match the tooth data for every tooth.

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
- **Anterior / posterior** (*Amendment A*): anterior = incisors and canines (Universal 6–11 and 22–27, deciduous C–H and M–R); posterior = premolars and molars (all other permanent teeth, deciduous molars).
- **Summary scope** (*Amendment A*): the summary counts teeth, not conditions (a tooth with two open caries counts once for caries) and is computed from the data already loaded in the section — no new report or endpoint.
- **Palmer glyphs** (*Amendment A*): Palmer uses the standard quadrant bracket characters; they are notation, not words, so they are identical in both languages and always read left-to-right.
- **Kind lives on the tooth entry** (*Amendment B*): as in §10, the kind belongs to the tooth-procedure entry; a procedure without a tooth carries none.
- **"Completed" procedures** (*Amendment B*): 009 records every procedure as completed (the only other status is cancelled), so rule 8 applies whenever a non-cancelled procedure of kind extraction or implant is recorded or edited onto a tooth.
- **Bridge-unit service** (*Amendment B*): one catalogue service priced per unit, pre-filling *bridge abutment*; the doctor picks *bridge pontic* for pontic units.
- **Implant drawing** (*Amendment B*): an implant procedure draws a crown ring, and the tooth's status becomes *implant* (rule 8), which keeps the existing implant styling.
- **Occlusal view only** (*Amendment B*): work is drawn on the existing occlusal chart; there is no side or root view, so a root canal appears as a mark in the centre of the crown.
- **Other services' kinds** (*Amendment B*): services outside the default catalogue keep no kind until service editing arrives with 013; their procedures default to *other* unless the doctor picks a kind.
- **Summary scope** (*Amendment B*): like Amendment A, the kind counts count teeth, not procedures.
- **Dependencies**: 009 encounters/procedures (tooth number and surface fields already exist), 003 RBAC `dental_chart:read/write` grants (already in the permission catalogue), 004 audit pipeline, 008 patient profile.
