# Feature Specification: Advanced Dental Chart

**Feature Branch**: `016-advanced-dental-chart`

**Created**: 2026-09-29

**Status**: Draft

**Input**: User description: "Advanced dental chart — a per-user Basic/Advanced chart style and a "Pick on chart" tooth picker — implements MVP Spec §10 Module 6 (v1.9 amendment: chart styles — Basic is today's occlusal arch, unchanged; Advanced draws every tooth as an anatomical buccal side view with roots (upper roots up, lower roots down) plus a five-surface top view (M/O/D/B/L or I) so surfaces stay visible and clickable; both styles draw the same data (§10 rule 7: conditions per surface by status, existing work by DentalProcedureKind, planned work dashed, tooth statuses, 015 image markers) and are display-only; Advanced additionally shows root-level detail — root canal fill, post, implant fixture replacing the roots, lesion at the apex, root caries/calculus at the neck, retained root; deciduous teeth sit under/over their permanent successors on one 16-column grid for child and mixed charts; the chart is always drawn left-to-right with the patient's right on the viewer's left, also in Arabic), §6 rule 9 (new per-user preference `chart_style` basic/advanced, default basic, next to v1.8 `time_format`, switched from the chart toolbar and remembered on every device), and §21 (the picker works for a patient without a chart and for users without dental_chart:read by showing a plain dentition, never calling the dental API); covers phases.md Phase 3 "Dental Chart UI (Odontogram)" (Advanced style extension) plus tooth entry in "Procedure management", "Treatment phases & planned procedures" and "Document upload" (a *Pick on chart* button in the encounter procedure dialog, the planned-procedure dialog and the document upload/edit teeth field — single-tooth or several teeth, click to toggle without Ctrl, Shift for a range, returns stored §10 tooth numbers in the chart's notation). The side-view artwork is ported (MIT © 2026 Zoltán Dul) from ZoliQua/React-Advanced-Odontogram by a one-off extraction script into a generated source file, like toothShapes.ts was ported from react-odontogram — the package itself is NOT embedded (owner decision, specs/010-dental-chart/spec.md Amendment A). The untracked dental-chart/ prototype in the repo root is a UX reference only; its code is not reused (it is buggy: DOM scraping, hex CSS, English only, no RTL, wrong Universal letters for 81–85). No new endpoints, no schema change, no §20 change. Owner decisions 2026-09-29: Advanced = side view + top view per tooth; per-user preference; picker included; built as feature 016 after 015 and before billing (billing and later backlog items shift by 4)."

**Source**: owner review (2026-09-29) of a teammate's prototype (`dental-chart/`, untracked, not part of the
product). The prototype showed that dentists read a chart faster when teeth look like teeth: a side view with
roots shows root-canal work, posts, implants and lesions at the root tip that today's top-down arch cannot show.
The prototype itself is a reference for the look only. Its code is not reused.

**Spec sections implemented**:
- §10 Module 6: a second chart style over the same data (rule 7), and *Pick on chart* for tooth-number fields.
- §6 rule 9: a new per-user interface preference.
- §21: the picker for patients without a chart and for users who may not read charts.
- §20 is unchanged. Every action on the Advanced chart is one that already exists on the Basic chart, with the same
  grants.

**phases.md items covered**:
- Phase 3 "Dental Chart UI (Odontogram)": the Advanced style extension.
- Tooth entry in Phase 3 "Procedure management", "Treatment phases & planned procedures" and "Document upload".

**MVP spec amendment (v1.9, applied before planning — constitution I)**:
- §6 rule 9 gains the preference *chart style* (basic / advanced, default basic).
- §10 gains a *Chart styles* subsection: the two styles, the Advanced drawing rules per work kind, condition and
  status, and the tooth layout for child and mixed charts. Both styles are display-only views of the same data.
- §10 gains a note on *Pick on chart*.
- §21 gains the edge cases for the picker.
- No new endpoints, no schema change, no state-machine change, no permission change.

**Out of scope**:
- Periodontal charting (019), the clinical-findings catalogue (017) and guided visit steps (018).
- Printing or exporting the chart.
- A lingual view and 3D views.
- A clinic-wide default style.
- Changing the surface picker drawn inside dialogs, which stays the top-down crown in both styles.
- Anything from the prototype's diagnosis screen, which 017 and 018 cover.

## Clarifications

### Session 2026-09-29

- Q: When a dialog needs one tooth, should one click on the chart pick it and return to the form? → A: Yes.
  One click chooses the tooth and returns (2 steps). A wrong pick is corrected by picking again.
- Q: What does clicking one surface of a tooth's top view on the Advanced chart do? → A: It selects the tooth and
  pre-fills that surface in the next *Add condition*. Nothing is saved until the condition is saved.
- Q: Which chart style does *Pick on chart* use? → A: The user's own chart style (the same preference as the
  patient chart).
- Q: May the side-view artwork, which is MIT-licensed and described by its author as traced from dental-anatomy
  textbook figures, be shipped? → A: Yes, ported with attribution. The MIT licence text is shipped in the
  application's third-party notices, and the provenance is recorded in the plan's research.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See the mouth as teeth with roots (Priority: P1)

A dentist switches the patient chart to *Advanced* once, and from then on every chart they open shows each tooth
from the side, with its crown and roots, plus a small top view of its five surfaces. At a glance they can see:
- which teeth had a root canal, have a post, or carry an implant;
- which teeth have a lesion at the root tip;
- which teeth are crowned or veneered;
- which surfaces carry caries or fillings.

A colleague who prefers the compact top-down arch keeps *Basic*.

**Why this priority**: this is the feature's reason to exist. Root-level work and findings are invisible on the
Basic arch today and must be read from the tooth panel one tooth at a time.

**Independent Test**: prepare a patient whose chart contains every condition type, every work kind, every tooth
status, planned work and a tooth with an X-ray. Switch to *Advanced* and check that each item is drawn, and that
*Basic* still draws what it drew before.

**Acceptance Scenarios**:

1. **Given** a user who has never chosen a style, **When** they open any chart, **Then** it is drawn in *Basic*,
   exactly as before this feature.
2. **Given** the chart toolbar, **When** the user chooses *Advanced*, **Then** the chart redraws as side views with
   top views, the choice is remembered, and every chart they open later is drawn in *Advanced*, including the
   chart inside a visit.
3. **Given** a user who chose *Advanced* on one computer, **When** they sign in on another computer, **Then** their
   charts are drawn in *Advanced* there too.
4. **Given** a tooth with a completed root canal, **When** the chart is in *Advanced*, **Then** the canal is drawn
   filled inside the roots. With a post, the post is drawn in the canal. With a crown, a cap covers the crown.
5. **Given** a tooth whose status is *implant*, **When** the chart is in *Advanced*, **Then** its roots are replaced
   by an implant fixture.
6. **Given** an open periapical lesion on a molar, **When** the chart is in *Advanced*, **Then** a lesion is drawn at
   the tip of each root.
7. **Given** an active caries condition on the mesial and occlusal surfaces, **When** the chart is in *Advanced*,
   **Then** those surfaces are coloured as active (red) on the top view and where visible on the side view. A
   monitored condition is amber, as on the Basic chart.
8. **Given** a missing tooth, **When** the chart is in *Advanced*, **Then** the tooth is drawn as a faint ghost with a
   cross. A pontic on it is drawn as a crown without a root, joined by a connector to the bridge teeth beside it.
9. **Given** the interface in Arabic, **When** the chart is in *Advanced*, **Then** the chart itself is still drawn
   with the patient's right on the viewer's left and the teeth in the same order, and only the toolbar, legend
   and cards mirror.

---

### User Story 2 - Work on the Advanced chart exactly like the Basic one (Priority: P1)

Everything a user does on the Basic chart works the same way on the Advanced chart:
- select one tooth to open its panel;
- Ctrl/Cmd-click or use the region filters to select several teeth;
- add a condition, set a status, *Treat* or *Plan*;
- switch Existing / Planned / Both;
- change the tooth notation;
- see the image markers.

**Why this priority**: a new drawing that loses any existing action would force users back to *Basic*. Parity is
what makes *Advanced* a real choice.

**Independent Test**: run the Basic chart's acceptance walk (select, multi-select, filters, add condition, bulk
status, *Treat*, *Plan*, work views, notation, markers) on the Advanced chart. Every step behaves the same and
produces the same saved data.

**Acceptance Scenarios**:

1. **Given** the Advanced chart, **When** the user clicks a tooth, **Then** that tooth is selected and its panel
   opens, as on the Basic chart.
2. **Given** the Advanced chart, **When** the user Ctrl/Cmd-clicks several teeth or chooses *Upper* or *Lower
   left*, **Then** those teeth are selected and the selection card offers the same actions as on the Basic chart.
3. **Given** the Advanced chart, **When** the user clicks a surface on a tooth's top view, **Then** the tooth is
   selected, and *Add condition* opens with that surface already chosen.
4. **Given** the Advanced chart and a keyboard-only user, **When** they Tab to a tooth and press Enter or Space,
   **Then** the tooth is selected, and each tooth announces the same name, status and findings as on the Basic
   chart.
5. **Given** *Planned* or *Both* for a user who may read plans, **When** the chart is in *Advanced*, **Then**
   planned work is drawn in the same shapes as existing work, but dashed in the planned colour. Users who may
   not read plans see no planned work.
6. **Given** the notation set to FDI, Universal or Palmer, **When** the chart is in *Advanced*, **Then** every tooth
   is labelled in that notation.
7. **Given** a saved change (condition, status, procedure), **When** the chart reloads, **Then** the selection
   stays, as on the Basic chart.

---

### User Story 3 - Pick teeth on the chart from a dialog (Priority: P2)

A dentist recording a procedure or planning one can press *Pick on chart* instead of typing a tooth number, and
click the tooth on a chart drawn in their style. A user filing an X-ray or photo does the same to tag several
teeth. The chosen teeth come back into the form in the user's notation.

**Why this priority**: it removes notation mistakes (FDI 36 versus Universal 19) and is the visual way to choose
teeth the prototype introduced. It is valuable, but typing still works, so it follows the chart itself.

**Independent Test**: from the encounter procedure dialog, the planned-procedure dialog and the document upload
and edit dialogs, pick teeth with *Pick on chart*. Check that each returns the right stored tooth numbers and
that the rest of the form is kept.

**Acceptance Scenarios**:

1. **Given** the procedure dialog with the form half filled, **When** the user presses *Pick on chart* and clicks
   tooth 36 (FDI notation), **Then** the dialog returns to the form with tooth 36 set, every other field kept, and
   the surface picker shown as if the number had been typed.
2. **Given** the planned-procedure dialog, **When** the user picks a tooth on the chart, **Then** the tooth is set
   in the same way.
3. **Given** the document upload dialog with the *Teeth* field shown, **When** the user presses *Pick on chart*,
   clicks three teeth (no Ctrl needed), Shift-clicks a fourth to add the range between, and presses *Use
   selection*, **Then** all the teeth in that range are set on the document.
4. **Given** the picker opened with teeth already chosen, **When** it opens, **Then** those teeth show as selected,
   and the user can clear all of them and return an empty choice.
5. **Given** a receptionist who may upload documents but may not read dental charts, **When** they press *Pick on
   chart*, **Then** a plain dentition with no clinical detail is shown and no chart data is requested.
6. **Given** a patient without a dental chart, **When** anyone presses *Pick on chart*, **Then** a plain dentition is
   shown (adult or child from the patient's age), and no chart is created.
7. **Given** the picker, **When** the user presses *Back*, **Then** the form returns unchanged.

---

### User Story 4 - Children and mixed dentition (Priority: P2)

For a child the Advanced chart shows the 20 primary teeth. For a mixed dentition it shows the permanent teeth
together with the primary teeth still in the mouth. Each primary tooth sits directly under (upper arch) or over
(lower arch) the permanent tooth that replaces it, so the dentist sees at once which successor is coming.

**Why this priority**: paediatric patients are a regular part of a dental clinic. Without this the Advanced style
would serve adults only.

**Independent Test**: open a child chart and a mixed chart (a child chart switched to adult, keeping its primary
teeth) in *Advanced*. Check which teeth are shown, the primary-under-successor alignment and the labels in all
three notations.

**Acceptance Scenarios**:

1. **Given** a child chart, **When** it is drawn in *Advanced*, **Then** the 20 primary teeth are shown with
   primary-tooth shapes. The upper primary canine sits in the column of the upper permanent canine.
2. **Given** a mixed chart, **When** it is drawn in *Advanced*, **Then** permanent and primary teeth are shown in
   separate rows, each primary tooth aligned with its successor.
3. **Given** Universal notation, **When** primary teeth are labelled, **Then** they read A–T in the standard order:
   lower right is P, Q, R, S, T from the second molar to the central incisor, so 85 is P and 81 is T.

---

### Edge Cases

- **Patient without a chart:** the chart section shows its *Initialise* empty state as today. The chosen style
  applies once the chart exists.
- **Implant status without a recorded implant procedure:** the tooth is still drawn with an implant fixture,
  because status alone decides.
- **Several conditions on one surface:** the most urgent is shown, active over monitoring, as on the Basic chart.
  Treated conditions are not drawn.
- **A condition and existing work on the same surface:** the condition is drawn over the work, as on the Basic
  chart.
- **Retained root:** the crown is drawn as a faint ghost and the root stump solid. Crown work recorded on the same
  tooth is still drawn, so the dentist sees the inconsistency.
- **Impacted or unerupted tooth:** it is drawn with a dashed outline, moved toward the root side (up for upper
  teeth, down for lower teeth, below the gum line), so it reads as not in the arch.
- **Bridge across a missing tooth:** the connector joins neighbouring teeth of the same arch and dentition that
  carry bridge work, as on the Basic chart. That includes across the midline (for example 11–21). It never joins an
  upper tooth to a lower one, or a permanent tooth to a primary one.
- **Narrow windows (tablet, visit side panel):** the chart keeps a legible tooth width and scrolls sideways inside
  its card. The page itself never scrolls sideways.
- **Unknown or removed preference value:** the chart falls back to *Basic*.
- **Picker with teeth hidden by the current dentition view** (for example a primary tooth chosen while viewing
  permanent teeth): those teeth stay chosen, are listed in the selection summary and are returned.
- **Picker for a document whose type has no teeth field** (not an X-ray or photo): no *Pick on chart* button,
  because the field is not shown.
- **A tooth picked for a procedure that is missing on the chart** (implant placement, pontic): it can be picked.
  The picker never refuses a valid tooth number.
- **Surface clicks without a pointer:** keyboard and screen-reader users cannot target a single surface on the
  chart. They choose surfaces in the dialog's surface picker, as today.
- **Very large mixed charts (52 teeth) on older clinic computers:** selection must stay instant; see SC-006.

## Requirements *(mandatory)*

### Functional Requirements

**Chart style preference**

- **FR-001**: Each user MUST be able to choose a chart style, *Basic* or *Advanced*, from the toolbar of every
  dental chart (patient profile and the chart opened from a visit). The default is *Basic*.
- **FR-002**: The chosen style MUST be remembered per user on every device and across sign-ins, as the other
  interface preferences are (§6 rule 9). Changing it MUST NOT change any chart data. It is recorded like any
  other preference change.
- **FR-003**: The *Basic* style MUST behave and look exactly as before this feature.

**Advanced drawing**

- **FR-004**: The *Advanced* style MUST draw each tooth as a column holding a side (buccal) view of the whole tooth,
  crown and roots, plus a top view of its five surfaces (mesial, distal, buccal, lingual and occlusal, or incisal
  for front teeth). The top view sits on the crown side of the tooth, and the tooth's label is nearby.
- **FR-005**: The upper arch MUST be drawn above the lower arch, with upper roots pointing up and lower roots
  pointing down. Within each arch the patient's right MUST be on the viewer's left, with a midline marked
  *patient's right / patient's left*. This order MUST NOT change with the interface language.
- **FR-006**: Each tooth MUST be drawn with the shape of its type, with a typical number of roots:
  - upper and lower incisors;
  - canines;
  - first and second premolars;
  - first molars;
  - second and third molars.

  Mirror-image teeth MUST be drawn as mirror images.
- **FR-007**: Primary teeth MUST be drawn with primary-tooth shapes, each aligned with the permanent tooth that
  succeeds it. Child charts show only primary teeth; mixed charts show both, in separate rows.
- **FR-008**: The *Advanced* style MUST draw the same data as the *Basic* style (§10 rule 7), with the same
  colours:
  - open conditions per surface, active or monitored;
  - whole-tooth conditions;
  - existing work by kind;
  - planned work;
  - tooth statuses;
  - bridge connectors;
  - the X-ray/photo marker (015).

  Anything visible on one style for a chart MUST be visible on the other.
- **FR-009**: The *Advanced* style MUST draw root-level detail:

  | Finding | How it is drawn |
  |---|---|
  | Root-canal work | The canal filled inside the roots |
  | Post and core | A post inside the canal |
  | Implant (status or procedure) | A fixture replacing the roots |
  | Periapical lesion, abscess | A lesion at each root tip |
  | Pulpitis, pulp necrosis | The pulp coloured |
  | Root caries, calculus | A band at the tooth's neck |
  | Resorption | The root tinted |
  | Retained root | A root stump with a ghost crown |

- **FR-010**: The *Advanced* style MUST draw crown work:

  | Work | How it is drawn |
  |---|---|
  | Crown, bridge abutment | A cap over the crown |
  | Veneer | A facing on the front surface |
  | Filling, sealant, inlay/onlay | The treated surfaces |
  | Pontic | A crown without a root |

  Kinds with no specific drawing (scaling, other) use the generic marker of the *Basic* style.
- **FR-011**: The tooth statuses MUST be drawn as follows:
  - missing: a faint ghost with a cross;
  - implant: per FR-009;
  - impacted or unerupted: a dashed outline moved toward the root side, below the gum line.
- **FR-012**: Planned work MUST use the same shapes as existing work, drawn dashed in the planned colour. The
  Existing / Planned / Both view MUST apply as on the *Basic* style, and planned work MUST be shown only to users
  who may read treatment plans.
- **FR-013**: The legend MUST explain every symbol the current drawing can show, including those found only on the
  *Advanced* style. Each tooth's hover text and accessible name MUST carry the same information in both styles.
- **FR-014**: On a typical laptop screen (1280 px wide) the adult *Advanced* chart MUST fit the patient-profile
  chart card without sideways scrolling. On narrower widths the chart MUST scroll sideways inside its card, never
  the page.

**Interaction parity**

- **FR-015**: On the *Advanced* style every chart interaction of the *Basic* style MUST work the same way and save
  the same data:
  - selecting one tooth (panel), Ctrl/Cmd-click and the region filters (selection card);
  - keyboard selection;
  - add condition, bulk condition, bulk status, *Treat* and *Plan*;
  - the notation switch, the work view and the selection kept after saving.
- **FR-016**: Clicking a surface on a tooth's top view MUST select that tooth. The next *Add condition* for that
  tooth MUST open with that surface already chosen, and the user can change it.

**Pick on chart**

- **FR-017**: *Pick on chart* MUST be offered:
  - next to the tooth field of the encounter procedure dialog and of the planned-procedure dialog, choosing one
    tooth;
  - next to the teeth field of the document upload and edit dialogs, choosing several teeth.

  The button is shown with the field and is enabled exactly when the field is enabled.
- **FR-018**: *Pick on chart* MUST show the chart inside the same dialog, in the user's chart style and notation,
  and MUST return to the form with every entered value kept. *Back* returns without change.
- **FR-019**: When the user may read the patient's chart and it exists, the picker MUST show the patient's teeth
  with their current state. Otherwise it MUST show a plain dentition and MUST NOT request chart data or create a
  chart (§21). The plain dentition is adult or child from the patient's age (§10 rule 2), and adult when the age
  is unknown.
- **FR-020**: The picker MUST offer:
  - a *Permanent / Primary / Mixed* switch, preset from the patient's chart or age;
  - the notation switch;
  - in several-teeth mode, the region filters.
- **FR-021**: In several-teeth mode a click MUST toggle a tooth, with no Ctrl needed. Shift-click MUST add every
  tooth between the last clicked tooth and this one, in reading order. The chosen teeth MUST be listed in the
  user's notation. *Use selection* returns them, including an empty choice.
- **FR-022**: In one-tooth mode, clicking a tooth MUST choose it and return to the form.
- **FR-023**: The picker MUST return stored tooth numbers (§10: Universal 1–32 for permanent teeth, FDI 51–85 for
  primary teeth). The form MUST then behave as if the user had typed them; for example, the procedure dialog shows
  its surface picker.

**Cross-cutting**

- **FR-024**: No new server action, permission or data field is introduced. Every action reachable from the
  *Advanced* chart or the picker MUST be allowed exactly as today (§20). The picker is available to anyone who
  can open the dialog it sits in.
- **FR-025**: All new text MUST exist in English and Arabic. Every new control MUST use design tokens and mirror in
  Arabic, except the tooth drawing itself (FR-005).
- **FR-026**: The application MUST ship the licence notices of the third-party tooth artwork it contains: the
  existing *Basic* crowns and the new side-view artwork, which the owner accepted with attribution (Clarifications
  2026-09-29). The notices name the source project, its copyright holder and the full MIT licence text.
- **FR-027**: Users of the *Basic* style MUST NOT download or wait for the *Advanced* artwork. Switching to
  *Advanced* MUST show a placeholder until the drawing appears.

### Key Entities

- **User preference — chart style**: a per-user interface setting with the values *basic* and *advanced*, stored
  and synchronised like the existing tooth-notation, work-view and time-format preferences. It is not part of the
  patient record.
- **Tooth artwork**: schematic anatomical side-view shapes per tooth type (crown, roots, pulp and canal outlines,
  root tips, neck line) plus primary-tooth shapes. This is reference data shipped with the application, not
  stored per patient.
- The patient chart data (chart, teeth, conditions, tooth procedures, planned procedures, document counts) is read
  only and is unchanged.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a reference chart holding every condition type, work kind, tooth status, planned item and an
  X-ray marker, 100% of the items visible on the *Basic* style are also visible on the *Advanced* style, and the
  reverse.
- **SC-002**: In a walkthrough, a dentist identifies every root-canal-treated, post-restored, implant and
  periapical-lesion tooth on an adult chart from the *Advanced* chart alone, without opening any tooth panel. On
  the *Basic* chart this needs the panel.
- **SC-003**: Switching style takes 1 step, and the choice is still in effect after signing out and in on another
  device in 100% of trials.
- **SC-004**: Choosing one tooth from a dialog with *Pick on chart* takes 2 steps (open, click). Choosing *n* teeth
  takes at most *n* + 2 steps, or 4 steps for a contiguous run using Shift.
- **SC-005**: Every existing chart acceptance test passes unchanged on the *Basic* style.
- **SC-006**: On a typical clinic computer the *Advanced* chart appears within 1 second of switching or opening, and
  selecting a tooth on a 52-tooth mixed chart responds within 100 ms.
- **SC-007**: All new text exists in English and Arabic, and the design-system guards (tokens, locale parity,
  gallery) pass.
- **SC-008**: A user without chart-read access who uses *Pick on chart* causes 0 chart data requests.

## Assumptions

- Everyone starts on *Basic*. Nobody is switched automatically, and there is no clinic-wide default in this
  feature.
- The side-view artwork is schematic, one drawing per tooth type, mirrored per side. It is illustrative, not
  radiographic, and individual root anatomy is not modelled.
- The artwork comes from an MIT-licensed open-source project. It is extracted once into the application's source
  with its licence notice, and the project's package is not added to the application.
- Colours, severity precedence and which conditions count as open are the *Basic* chart's rules. The *Advanced*
  style adds shapes, not new meanings.
- The chart in a visit and the chart on the profile share the one preference.
- In several-teeth mode the user confirms with *Use selection*. One-tooth mode returns on click (Clarifications).
- The dialogs' surface picker keeps its current top-down crown drawing in both styles.
