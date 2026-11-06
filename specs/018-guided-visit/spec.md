# Feature Specification: Guided Visit

**Feature Branch**: `018-guided-visit`

**Created**: 2026-09-29

**Status**: Draft

**Input**: User description: "Guided visit — implements MVP Spec §9 Module 5 (v1.11 amendment: the visit page shows the encounter flow as steps — Complaint, Findings, Chart, Procedures, Plan, Summary — with completion ticks, never blocking *Complete visit*; the dental chart is embedded in the visit page in the user's chart style instead of a separate window; a visit summary with soft warnings for empty steps before completing) and §18 (encounter flow unchanged); covers phases.md Phase 3 "Clinical encounter UI" (extension) and "Guided visit". Client only — no new endpoints, no schema change, no §20 change. Builds on 016 (chart styles, picker) and 017 (findings)."

**Source**: owner review (2026-09-29) of a teammate's prototype, which had a visit step bar (Visit → Diagnosis →
Services → Orders → Summary). Today the visit page is one long page. The dental chart opens in a separate window
that hides the visit while it is open, and has to be closed before anything the chart suggests can be done (for
example, *Treat* has to close the chart to open the procedure form). Nothing on the page shows what has been done
and what is still missing before *Complete visit*.

**Spec sections implemented**:
- §9 Module 5: the encounter flow shown as steps, the chart embedded in the visit, and a visit summary.
- §18: the encounter state machine is unchanged.
- §10: the chart's actions from inside a visit (*Treat*, *Plan*).
- §22: the critical path steps 9–17 in one place.
- §20: unchanged. Every control keeps the permission it has today (including 017's assistant view).

**phases.md items covered**: Phase 3 "Clinical encounter UI" (extension) and "Guided visit" (added by the roadmap
commit).

**MVP spec amendment (v1.11, applied before planning — constitution I)**:
- A §9 rule: the visit page presents the flow as steps with completion marks that never block completion (beyond
  today's rule that an empty visit cannot be completed), with the chart shown inside the visit and a summary before
  completing.
- A note in §9 *Encounter Flow*.
- No entity, endpoint, state or permission change.

**Out of scope**:
- Billing and *Services / Orders* steps (billing is 020).
- Periodontal charting (019). Its exam could become an optional step later.
- Printing a visit summary.
- Enforcing a step order (steps are guidance, not a wizard).
- Changes to how each section saves (explicit saves stay as today, §9 rule 10).

## Clarifications

### Session 2026-09-29

- Q: How is the embedded chart shown in the visit? → A: **Always open** in the *Chart* step. There is no
  collapse.
- Q: When does the *Chart* step get its tick? → A: When a condition or tooth procedure is recorded in this visit,
  **or** when the dentist presses *Mark chart reviewed* (for a check-up with nothing new). The reviewed mark lasts
  for the page session only and is not stored.
- Q: Where does the follow-up live? → A: **In *Summary***. The follow-up card (needed, date, notes, *Book
  follow-up*) moves from the side column into the *Summary* step, next to *Complete visit*.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See the visit as steps and jump between them (Priority: P1)

The doctor opens a visit and sees a step bar under the visit header: *Complaint*, *Findings*, *Chart*, *Procedures*,
*Plan*, *Summary*. A step shows a tick once its part is done. A click on a step scrolls to that part of the page.
The bar stays visible while scrolling and highlights the part currently on screen. Steps can be done in any order,
and none of them stops the doctor from completing the visit.

> **Amended 2026-11-06 (DOC-02):** Superseded in part by the owner's reception walk of 2026-10-19 (MVP spec §9 rule 16, *Revised 2026-10-19, 2026-10-23 and v1.49*): the visit page now shows ONE section at a time, chosen with the `VisitPanelBar` buttons (kept in the address as `?panel=`); inactive sections are `hidden` (`client/src/pages/Encounter.tsx:126-130,868,888,1106`). The step ticks still exist (as completion marks and counts on those buttons); the sticky scrolling bar, scroll-to-anchor and scroll spy of this story do not. `StepBar` (`packages/ui/src/StepBar.tsx`) is now used only by the dev gallery and `client/src/hooks/useScrollSpy.ts` only by its test.

**Why this priority**: it gives the long visit page a map. Its value doesn't depend on the chart or summary
changes.

**Independent Test**: on an open visit, record a complaint, a finding and a procedure. The matching steps tick, the
others don't; clicking *Procedures* brings the procedures section to the top; the bar stays in view while
scrolling.

**Acceptance Scenarios**:

1. **Given** a new visit with nothing recorded, **When** it opens, **Then** the step bar shows six steps with no
   ticks, and the first step is highlighted.
2. **Given** the complaint is saved, **When** the page updates, **Then** *Complaint* shows a tick. Typed but unsaved
   text does not tick it.
3. **Given** a finding (017) or a procedure is added, **When** the page updates, **Then** *Findings* or *Procedures*
   ticks. Removing the last one clears the tick.
4. **Given** the step bar, **When** the doctor clicks *Plan*, **Then** the page scrolls so the plans section is
   right below the sticky header, and keyboard focus moves to its heading.
5. **Given** the doctor scrolls through the page, **When** a section reaches the top, **Then** its step is
   highlighted as the current one.
6. **Given** some steps have no tick, **When** the doctor presses *Complete visit*, **Then** completion works as
   today. Only today's rule, that an empty visit cannot be completed, still applies.

---

### User Story 2 - The chart inside the visit (Priority: P1)

The patient's dental chart is part of the visit page, in the *Chart* step, drawn in the user's chart style (016).
The doctor selects a tooth, sees its conditions and history, and presses *Treat* or *Plan this tooth*. The procedure
or plan form opens straight away, without closing any chart window first. When a procedure is saved (for example an
extraction, or a filling that resolves a caries), the chart updates by itself and keeps the doctor's place.

**Why this priority**: the chart is at the centre of a dental visit. Opening and closing it in a separate window is
the most repeated extra step in the visit today.

**Independent Test**: in an open visit, select tooth 36 in the *Chart* step and press *Treat* on its caries. The
procedure form opens pre-filled; after saving, tooth 36 shows the filling and no open caries, with the chart still
at the same place.

**Acceptance Scenarios**:

1. **Given** an open visit and a user who may read the chart, **When** the page loads, **Then** the *Chart* step
   shows the patient's chart inline, in the user's chart style, with the same toolbar, selection card and tooth
   panel as on the patient profile.
2. **Given** a tooth with an open condition, **When** the doctor presses *Treat*, **Then** the procedure form opens
   pre-filled (as 015) and the chart stays on the page behind it.
3. **Given** a saved procedure that changes the chart (a filling resolving a caries, an extraction making the tooth
   missing), **When** the form closes, **Then** the chart shows the change without a page reload, and the selected
   tooth stays selected.
4. **Given** a doctor who may write treatment plans, **When** they select teeth in the visit's chart, **Then** *Plan
   this tooth* and *Plan procedure for selected teeth* are offered, as on the patient profile.
5. **Given** a condition added on the chart during the visit, **When** it is saved, **Then** it is linked to the
   visit, and the *Chart* step shows a tick.
6. **Given** a user who may not read the chart, **When** the page loads, **Then** there is no *Chart* step and no
   chart.
7. **Given** a patient without a chart, **When** the *Chart* step is shown, **Then** it offers *Initialise* as the
   profile does, for users who may write the chart.

---

### User Story 3 - Visit summary before completing (Priority: P2)

At the end of the page, the *Summary* step lists what the visit recorded:
- the complaint;
- the findings by kind;
- chart changes made in this visit;
- procedures with the visit total;
- treatment plans;
- documents;
- the follow-up.

It shows soft warnings for anything that looks missing, such as no complaint, no diagnosis, no procedure, notes
typed but not saved, or a follow-up marked needed but not booked. *Complete visit* sits in the summary as well as in
the header.

**Why this priority**: it catches omissions before the visit is closed, but completing the visit works without it.

**Independent Test**: on a visit with a complaint and a procedure but no diagnosis, open *Summary*. It lists the
complaint, the procedure and the total, and warns "No diagnosis recorded". Completing still works.

**Acceptance Scenarios**:

1. **Given** an open visit, **When** the doctor opens *Summary*, **Then** it lists every recorded part in the order
   of the steps, each with a link back to its step.
2. **Given** nothing recorded in a step, **When** the summary is shown, **Then** it shows a soft warning for the
   missing complaint, diagnosis and procedures, and the empty steps are listed as "not recorded". None of this
   blocks *Complete visit*.
3. **Given** notes typed but not saved, **When** the summary is shown, **Then** it warns that they will be saved on
   completion, as §9 rule 10 already does.
4. **Given** *Follow-up needed* is ticked without a date, or without a booked appointment, **When** the summary is
   shown, **Then** it warns and offers *Book follow-up*.
5. **Given** a completed visit, **When** it is opened, **Then** the summary shows the same recap read-only, with no
   warnings, and every step shows its tick state.
6. **Given** a user who may not complete visits (not a provider, or an assistant), **When** the summary is shown,
   **Then** there is no *Complete visit* button.

---

### Edge Cases

- **Completed or cancelled visit:** the step bar and summary are shown read-only. The chart is shown read-only (no
  *Treat*, no *Plan*, no condition writes), as today in the chart window.
- **Assistant view (017):** the step bar shows only the steps the assistant can see, and only *Findings* is
  writable. No *Complete visit*.
- **Narrow screens:** the step bar scrolls sideways within itself and the page does not. The chart keeps its own
  sideways scroll (016).
- **Language switch:** unsaved notes and follow-up drafts are kept (as today), and the steps re-label.
- **Chart save refused by the server:** the chart shows the refusal as today, and nothing else on the page reloads.
- **Two tabs on the same visit:** each tab's steps reflect what it has loaded. A reload shows the current state, as
  today.
- **Plan created from the chart:** the *Plan* step ticks when the plan is created from this visit.
- **Documents attached from the header or the tooth panel:** they appear in the summary's documents list (the
  existing refresh signal).
- **Keyboard and screen readers:** the step bar is a navigation list. The current step is announced as current, and
  completed steps are announced as completed.

## Requirements *(mandatory)*

### Functional Requirements

**Step bar**

- **FR-001**: The visit page MUST show a step bar with *Complaint*, *Findings*, *Chart*, *Procedures*, *Plan* and
  *Summary*. A step is omitted when the user may not see its section (for example *Chart* without chart-read
  access, *Plan* without plan-read access).
- **FR-002**: The step bar MUST stay visible under the visit header while the page scrolls.
- **FR-003**: Clicking a step MUST scroll to its section (respecting reduced-motion settings) and move keyboard focus
  to the section heading.
- **FR-004**: The step whose section is at the top of the view MUST be marked as current.
  > **Amended 2026-11-06 (DOC-02):** FR-002 to FR-004 and SC-002 are replaced by the one-section-at-a-time `VisitPanelBar` (MVP §9 rule 16, revised 2026-10-19; `client/src/pages/Encounter.tsx:1106`): no scroll-to-section and no scroll spy; the current section is the chosen panel.
- **FR-005**: A step MUST show a completion mark when its part is done:

  | Step | Done when |
  |---|---|
  | *Complaint* | A saved chief complaint or saved clinical notes exist |
  | *Findings* | At least one finding exists |
  | *Chart* | At least one tooth condition was linked to this visit, a procedure of this visit has a tooth, or the user pressed *Mark chart reviewed* on this page (session only, not stored) |
  | *Procedures* | At least one non-cancelled procedure exists |
  | *Plan* | A plan was created from this visit, or a planned procedure was recorded in this visit |
  | *Summary* | The visit is completed |

  Marks MUST update immediately after each save, without a page reload.
- **FR-006**: Steps MUST NOT block anything. *Complete visit* stays available in the header, with today's rules and
  confirmation, and only the existing empty-visit rule applies.

**Chart inside the visit**

- **FR-007**: The dental chart MUST be shown inline and always open in the *Chart* step, for users who may read
  it, in the user's chart style, with all its current behaviour. On an open visit, the step offers *Mark chart
  reviewed* (FR-005). The separate chart window and its header button are removed; the
  header button scrolls to the *Chart* step instead.
- **FR-008**: On an open visit, *Treat* on a condition MUST open the procedure form pre-filled (015) without closing
  anything first. Chart conditions added during the visit MUST be linked to the visit, as today.
- **FR-009**: On an open visit, users who may write treatment plans MUST get the chart's planning actions (*Plan this
  tooth*, *Plan procedure for selected teeth*), as on the patient profile.
- **FR-010**: After any save on the visit page that can change the chart (a procedure saved or cancelled, a planned
  item recorded, *Add to chart* from 017), the chart MUST refresh its teeth in place and keep its selection.
- **FR-011**: On a completed or cancelled visit, the chart MUST be read-only.

**Summary**

- **FR-012**: The *Summary* step MUST list, in step order:
  - the complaint and notes;
  - findings grouped by kind, with codes and teeth;
  - chart conditions added in this visit;
  - procedures with teeth, and the visit total;
  - plans created or advanced in this visit;
  - documents linked to the visit;
  - the follow-up, as the editable follow-up card (needed, date, date shortcuts, notes, *Save*, *Book follow-up*),
    moved here from the side column with its current behaviour.

  Each part links back to its step.
- **FR-013**: The summary MUST show soft warnings (never blocking) for:
  - no complaint or notes;
  - no diagnosis;
  - no procedure;
  - notes typed but not saved (they will be saved on completion);
  - follow-up needed without a date or without a booked appointment, with *Book follow-up* offered.

  It shows no warnings on completed or cancelled visits.
- **FR-014**: The summary MUST offer *Complete visit* to the users who see it in the header today (providers on open
  visits), with the same confirmation and the same saving of pending notes.

**Cross-cutting**

- **FR-015**: No new endpoint, stored field, state or permission. The only server change exposes each treatment
  plan's existing visit link in the plan lists, so the *Plan* tick survives a reload. Every control keeps its current
  permission, including 017's assistant view.
- **FR-016**: All new text MUST exist in English and Arabic. The step bar is a new design-system primitive: a
  navigation list whose current step is announced as current and whose completed steps are announced as completed,
  and it mirrors in Arabic.

### Key Entities

No new data. The visit's steps and summary are derived from what the page already loads:
- the visit (notes, findings, procedures, follow-up);
- the patient's chart teeth (conditions with their visit link);
- the patient's plans (plan visit link, recorded items);
- the visit's documents.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: *Treat* a condition on tooth 14 during a visit takes at most 5 steps from the visit page, down from 6
  (015), because there is no chart window to open.
- **SC-002**: Reaching any section of the visit page takes 1 step from anywhere on the page.
- **SC-003**: A typical visit (complaint, one diagnosis, two procedures, complete) takes no more steps than today (21
  per the step audit), and fewer when the chart is used.
- **SC-004**: In 100% of cases, a chart change caused by a saved procedure is visible on the visit page without a
  reload, within 1 second.
- **SC-005**: 0 visits are blocked by the steps or the summary. Only the existing empty-visit rule refuses
  completion.
- **SC-006**: All new text exists in English and Arabic, and the design-system guards pass.

## Assumptions

- The six steps and their order follow the prototype and MVP §9's flow. Documents belong to the *Chart* step (X-rays
  are read with the chart), and the follow-up belongs to *Summary* (clarified).
- The chart in the visit uses the same component and preferences as the patient profile; its style is the user's
  (016).
- "Chart conditions added in this visit" are the conditions whose visit link is this visit.
- The visit page stays one scrolling page. Steps are anchors, not separate screens.
  > **Amended 2026-11-06 (DOC-02):** No longer true since 2026-10-19: the page shows one section at a time (`Encounter.tsx:888` hides the inactive sections); see the amendment under User Story 1.
- Tick states are computed on the page; nothing about steps is stored.
