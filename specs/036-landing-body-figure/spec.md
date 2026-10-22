# Feature Specification: Landing Body Figure — Layered Anatomy

**Feature Branch**: `036-landing-body-figure`

**Created**: 2026-10-22

**Status**: Draft

**Input**: User description: "Landing body figure — layered anatomy inspired by Human Atlas (github.com/slorksmo/
Human-Atlas, MIT — look only, nothing of its code/models/data); implements MVP §26 G33–G34 (v1.32, amends 033 G29);
covers phases.md: 'Public site — layered body figure' (036). Scope: landing/ only — the explorer's body depth draws
original code-generated vector anatomy in three layers (skin outline, simplified skeleton, organs as the selectable
regions: brain→brain, heart→chest, lungs→lungs, liver/stomach/intestines→abdomen, kidneys→kidneys, bladder→pelvis,
large joints→joints; head depth eyes/ent/face/mouth and the mouth-depth dental arch unchanged); a Skin / Skeleton /
Organs switch (three toggle buttons, Organs default, body depth only, keyboard reachable, not tracked) that changes only
the drawing (Skin also lights the skin region); heartbeat ~1 s and breathing ~4 s only without reduced motion; explorer
chunk ≤ 15 KB gzip inside the 033 budgets (home ≤ 90 KB, chunk ≤ 35 KB); new stage tokens with ≥ 3:1 contrast on the
stage; never mirrored in Arabic; anchor keys, button list, label cards, zoom and events unchanged. Owner decisions
2026-10-22: layered anatomy SVG (not silhouette polish, not three.js); add the switch; tasks must have a separate Tests
phase (written first) and a separate UI build phase."

## Placeholders pending the owner

| Decision | Built now | Pending |
|---|---|---|
| Final look of the figure | Original code-drawn anatomy in the site's stage colours, reviewed live in both languages | Owner sign-off after the live look (answers 033's "art direction" item in `docs/todo-later.md`) |
| A 3D figure | Not built — the renderer seam of 033 stays, so a 3D scene can replace the drawing later | Whether ever to add one (would need its own budget decision) |

## Clarifications

### Session 2026-10-22 (owner)

- Q: How should the figure look, given Human Atlas as the reference? → A: A layered anatomy drawing (skin, skeleton,
  organs) in light vector art — not a polish of today's silhouette, and not a 3D model.
- Q: Add a way to look through the layers? → A: Yes — a *Skin / Skeleton / Organs* switch.
- Q: How should the work be organised? → A: As its own Spec Kit feature; the tasks keep the tests (written first) and
  the interface build in separate phases.
- Q: Should the *Skin / Skeleton / Organs* switch behave as three on/off buttons or as one choice of three? → A: One
  choice of three — a radio group (the kit's segmented control: one tab stop on the chosen view, arrow keys move and
  choose, mirrored in Arabic, Home/End). *Auto-picked after research: WAI-ARIA keeps `aria-pressed` for on/off toggles;
  a mutually exclusive set is a radio group.*
- Q: How long may the heartbeat and breathing run on their own? → A: At most 5 seconds when the body view appears,
  then the figure rests; the heart or lungs move again only while the visitor points at them or focuses their button.
  *Auto-picked after research: WCAG 2.2.2 (Level A) requires a pause control for motion that starts by itself, lasts
  more than 5 seconds and runs beside other content; motion the visitor starts by pointing is not covered.*

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Pick a part of the body by its organ (Priority: P1)

A doctor on the public site's journey sees a calm, believable human figure instead of a few plain shapes. The organs
are drawn where they belong — brain, lungs, heart, liver, stomach, intestines, kidneys, bladder, the large joints — and
each organ is the place to point at: it lights up, the label card shows the specialties of that part of the body, and a
click lists them, exactly as before.

**Why this priority**: the figure is the first thing a doctor touches in the journey; the owner asked for it to look
real and "how nice" without making the page heavier. Everything else in this feature decorates this.

**Independent Test**: open the journey, choose *Explore by body*; rest the pointer on the heart → the label card shows
*Cardiology · Not yet*; click the kidneys → the specialties of the kidneys are listed; tab through the region buttons
→ the same organ lights up for each body region.

**Acceptance Scenarios**:

1. **Given** the explorer at body depth, **When** the doctor looks at the figure, **Then** a body outline, a faint
   skeleton and the organs are drawn, and every body region that has specialties sits on its organ (brain, heart,
   lungs, abdomen organs, kidneys, bladder, large joints).
2. **Given** an organ whose region has specialties, **When** the pointer rests on it or its region button has focus,
   **Then** that organ lights up and the label card shows the region's specialties with their status.
3. **Given** an organ, **When** it is clicked, **Then** the region is chosen and its specialties are listed (the same
   result as pressing its region button).
4. **Given** the head region, **When** it is chosen, **Then** the view zooms into the head as before (eyes, ears and
   nose, face, mouth), and the mouth still opens the dental arch.
5. **Given** an organ whose region has no specialty, **When** the pointer rests on it, **Then** it stays quiet (drawn,
   not lit, not clickable), as regions without specialties behave today.

---

### User Story 2 — Look through the body by layer (Priority: P2)

Above the figure, a choice of three — *Skin*, *Skeleton*, *Organs* — lets the doctor bring one layer forward. *Organs* is
shown first. *Skeleton* brings the bones forward and dims the rest; *Skin* shows the body's surface and lights the
skin region (dermatology) the way hovering *Skin* does today. The choice changes only the picture: the region buttons,
the label cards and what a click does stay the same.

**Why this priority**: it is the part of Human Atlas the owner wanted to keep — a sense of looking inside the body —
but the figure is already useful without it.

**Independent Test**: at body depth choose *Skeleton* → the bones are in front and *Skeleton* shows as chosen; choose
*Skin* → the outline glows; choose *Organs* → back to the first look; zoom into the head → the choice is gone;
zoom out → they are back with the same choice; do it all by keyboard.

**Acceptance Scenarios**:

1. **Given** the explorer opens, **When** the body is shown, **Then** *Organs* is the chosen view.
2. **Given** body depth, **When** the doctor chooses *Skeleton*, **Then** the skeleton is drawn in front, the organs
   and skin are dimmed, and only *Skeleton* shows as chosen.
3. **Given** body depth, **When** the doctor chooses *Skin*, **Then** the body surface is in front and the skin region
   is lit as when hovering its button.
4. **Given** any choice, **When** the doctor hovers, focuses or clicks a region, **Then** that region behaves as in
   User Story 1 (the lit region is always fully visible, whatever layer is in front).
5. **Given** the head or mouth depth, **When** it is shown, **Then** the choice is not shown; **When** the
   doctor zooms back to the body, **Then** they return with the earlier choice still chosen.
6. **Given** keyboard only, **When** the doctor tabs to the choice, **Then** focus lands on the chosen view, the arrow
   keys move to and choose the next view (in reading order, mirrored in Arabic), and screen readers announce the
   group's name and which view is chosen.

---

### User Story 3 — A calm, living figure that never slows the page (Priority: P2)

When the body appears, the heart beats gently about once a second and the lungs breathe about every four seconds for
a few seconds, then the figure rests — enough to feel alive, never distracting. Pointing at the heart or the lungs
wakes them again while the pointer stays. A doctor who asked the device for reduced motion sees a still figure. The
page stays as quick as before: the figure arrives with the explorer, after the greeting, within the site's limits.

**Why this priority**: the motion adds life but must never cost speed or comfort.

**Independent Test**: open the explorer → the heart and lungs move softly, then rest within 5 seconds; rest the
pointer on the heart → it beats until the pointer leaves; switch the device to reduced motion and reload → nothing
moves; build the site → the size check passes with the explorer at or below its target.

**Acceptance Scenarios**:

1. **Given** no reduced-motion preference, **When** the body is shown, **Then** the heart pulses about once a second
   and the lungs expand and relax about every four seconds, and all of it stops within 5 seconds.
2. **Given** the figure at rest, **When** the heart or the lungs are lit by the pointer or by their button's focus,
   **Then** that organ moves again until it is no longer lit.
3. **Given** a reduced-motion preference, **When** the body is shown or an organ is lit, **Then** nothing on the figure
   moves (the existing zoom also settles at once, as in 033).
4. **Given** the site is built, **When** the size check runs, **Then** the home page and every on-demand part stay
   within the 033 limits and the explorer stays within its own target.

### Edge Cases

- **Region moved in the console**: a region whose anchor is changed in the console (G29) appears on the organ of its
  new anchor; an anchor with no specialties leaves its organ quiet.
- **Older snapshot without anchors**: regions fall back to their slug's default anchor (033), so the organs still map.
- **Region without a place on the figure** (e.g. the mind, whole person): stays a button only, as today.
- **Phone width (~390 px)**: the three layer options fit on one line above the figure in both languages, and the
  smallest organ (kidneys) is still easy to tap (its target is no smaller than today's).
- **Arabic**: the page reads right-to-left, the figure is not mirrored (the heart stays on the viewer's right), and the
  three options follow the page's direction.
- **Site theme**: the journey stage stays dark in the light and dark site themes; the figure's colours do not change.
- **Reduced motion turned on while the page is open**: the motion stops without a reload.
- **Changing layer while a region is chosen**: the chosen region and its list stay; only the picture changes.
- **Resting the pointer on the heart for a long time**: it keeps beating while lit — motion the visitor started — and
  rests when the pointer leaves; a region that is only *chosen* (not pointed at) glows without moving.
- **Coming back to the body view** (zoom out): the opening motion plays again for at most 5 seconds.
- **Hovering *Skin* in the region list while *Skeleton* is chosen**: the outline lights as today; the chosen layer
  does not change.
- **No script / slow device**: the journey keeps 033's fallback (the region buttons and specialty list remain the
  path); the figure is decoration for assistive technology.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The explorer's body depth MUST draw three layers — the body outline (skin), a simplified skeleton, and the
  organs — as original artwork generated for this project (nothing traced, bought or copied, including from Human
  Atlas).
- **FR-002**: The drawn organs MUST be the selectable shapes of the body regions: brain → `brain`; heart → `chest`;
  lungs → `lungs`; liver, stomach and intestines → `abdomen`; kidneys → `kidneys`; bladder → `pelvis`; large joints
  (shoulders, elbows, knees) → `joints`. Every body anchor of 033 except `head`, `skin` and `whole` MUST have at least
  one organ.
- **FR-003**: The `head` anchor MUST keep a selectable shape that zooms into the head; the head depth (eyes, ears and
  nose, face, mouth) and the mouth depth (dental arch) MUST keep their 033 behaviour.
- **FR-004**: Only organs whose region has specialties MUST react to the pointer (light up, show a pointer cursor,
  select on click); the others MUST stay drawn and quiet.
- **FR-005**: A lit organ (hovered, focused through its button, or chosen) MUST be fully visible whatever layer is in
  front.
- **FR-006**: The explorer MUST show a *Skin / Skeleton / Organs* choice at body depth only — one named group of three
  options behaving as a radio group (one tab stop on the chosen option, arrow keys move and choose in reading order,
  mirrored in Arabic, Home/End jump), with *Organs* chosen by default and exactly one chosen at a time; screen readers
  MUST hear the group's name and which option is chosen.
- **FR-007**: The chosen layer MUST be drawn in front at full strength and the other layers dimmed; *Skin* MUST also
  light the outline as the skin overlay does today.
- **FR-008**: The switch MUST NOT change the region buttons, the label cards, the chosen region, the zoom, the tracked
  site events, or what a click on an organ does; changing it MUST NOT send any site event.
- **FR-009**: The layer choice MUST survive zooming into the head or mouth and back for the rest of the visit; it is
  not remembered between visits.
- **FR-010**: Without a reduced-motion preference, when the body view appears the heart MUST pulse about once a second
  and the lungs MUST breathe about every four seconds, and this motion MUST stop within 5 seconds (WCAG 2.2.2); after
  that, the heart or the lungs MUST move only while lit by the pointer or by their button's focus. With the preference
  (including one turned on while the page is open), nothing on the figure MUST move.
- **FR-011**: The figure MUST NOT be mirrored in Arabic; the switch's labels MUST be available in Arabic and English
  (*Skin / Skeleton / Organs* — «الجلد / الهيكل العظمي / الأعضاء»).
- **FR-012**: New figure colours MUST be stage tokens with at least 3:1 contrast against the stage; no colour values
  outside the tokens.
- **FR-013**: The home page MUST stay within its 90 KB (compressed) script limit and every on-demand part within 35 KB;
  the explorer's part SHOULD stay at or below 15 KB compressed; the size check of the build MUST pass.
- **FR-014**: The drawing MUST stay decorative for assistive technology (hidden from it); the region buttons remain the
  equal keyboard and screen-reader path.
- **FR-015**: Each organ's pointer target MUST be at least as large as the shape that anchor had in 033.

### Key Entities

- **Anchor** (existing, 033): a named place on the drawing (`brain`, `chest`, `lungs`, …) that registry regions point
  to. Unchanged — this feature only changes how each anchor is drawn.
- **Organ shape** (new, drawing only): an organ outline tied to one anchor; an anchor can have several (abdomen: liver,
  stomach, intestines; joints: six joints).
- **Layer** (new, view only): *skin*, *skeleton* or *organs* — which part of the drawing is in front; held only for
  the visit.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All 7 body-depth anchors with organs (brain, chest, lungs, abdomen, kidneys, pelvis, joints) are drawn as
  organs, and each region with specialties is reachable from the body view in at most 2 interactions by pointer and by
  keyboard — the same as before.
- **SC-002**: The explorer's on-demand code is at most 15 KB compressed, and the home page stays at most 90 KB (today
  about 83 KB); the size check passes.
- **SC-003**: With reduced motion, 0 animations run on the figure; without it, the heart beats at 55–65 per minute,
  the lungs complete a breath every 3.5–4.5 seconds, and the motion that starts by itself ends within 5 seconds.
- **SC-004**: 100% of the new figure colours reach at least 3:1 contrast against the stage.
- **SC-005**: The journey's quality scores stay at or above 90 in both languages (033 measured 97 Arabic, 98 English).
- **SC-006**: The owner signs off the figure's look after a live review in both languages, on a desktop and a phone
  width.

## Assumptions

- **Public site only**: no change to the server, the registry, the console or the clinic app; anchor keys and their
  meaning are the ones the server already validates (033).
- **No new dependency and no model files**: the figure is drawn from compact point lists in code, keeping 033's
  renderer seam (a 3D renderer stays a possible later feature).
- **Gender-neutral, front-facing figure**, anatomically proportioned and simplified — enough to recognise each organ,
  not a medical illustration.
- **Not tracked**: the layer switch sends no site event (G30's events are unchanged).
- **Human Atlas** (MIT code, CC BY 4.0 data) is a visual reference only; since nothing of it is used, no licence notice
  is needed; the reference is recorded in the research notes.
- **One runner at a time** on this machine; the work touches only `landing/` and the docs.
