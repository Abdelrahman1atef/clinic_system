# Feature Specification: Landing Experience — Meet Your Clinic Before You Create It

**Feature Branch**: `033-landing-experience`

**Created**: 2026-10-19

**Status**: Draft

**Input**: User description: "Landing experience v2 — implements MVP Spec §26 part 3 (amendment v1.28: the doctor's
journey on the public site — greeting, explore by body or browse specialties, a 2.5D layered anatomy explorer with
label cards and a zoom into the chosen region, a dental-arch scene where the workspace assembles from the specialty's
included coverage, a step-by-step tour on real product screenshots captured automatically from the fictional demo
clinic, an honest not-yet screen with the specialty request, live registry reads with the build snapshot as fallback,
new journey events in the funnel, a broad catalogue of not-yet specialties seeded so the whole body is explorable;
dark journey, light content; motion within the LANDING_PAGE_SPEC budgets) and §26 G14–G26 (public reads, site events,
claims guardrail); covers phases.md Phase 9 'Public site experience v2'. The owner's concept: 'The website doesn't
tell the doctor what the system is — it lets the doctor discover how the system fits their specialty.' No WebGL in
this feature (2.5D SVG with a renderer seam for a later three.js scene). Every string in English and Arabic; claims
stay true to the registry; LCP stays the greeting text; keyboard and screen-reader path equal to the pointer path."

## Placeholders pending the owner

| Decision | Built now | Pending |
|---|---|---|
| Art direction of the figure | Original in-house vector anatomy (layers, glow), tokens for stage and glass colours | Owner / designer review; a 3D renderer later behind the seam |
| Screenshots | Captured from the fictional demo clinic in Arabic and English, light and dark | Owner approval of the shots (and the demo data shown in them) |
| New specialties' copy | Bilingual names and one-line summaries for ~12 not-yet specialties | Owner review of names and summaries |
| Brand (D12) | `Clinic System` / «نظام العيادة» as in 031 | Real brand |

## Clarifications

### Session 2026-10-19 (owner)

- Q: When? → A: Right after 032 merges; this becomes 033 and later features shift by one.
- Q: Body style? → A: 2.5D layered vector anatomy (no WebGL, no model licence); a renderer seam allows a 3D scene later.
- Q: Theme? → A: The journey scenes are dark (near-black stage, soft glow, glass cards); pricing, security, FAQ and legal stay light.
- Q: Tour? → A: Real screenshots, captured automatically from the demo clinic and regenerated each release.
- Q: Registry? → A: Seed a broad catalogue of not-yet specialties (about twelve) with their body regions.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Be greeted and choose how to explore (Priority: P1)

A doctor opens the site and is greeted ("Hi, Doc." → "Let's dive into your practice." → "One system. Built around
the way you practice.") on a dark stage, then chooses *Explore by body* or *Browse specialties*, or skips the intro.

**Independent Test**: open `/` and `/en/`; the greeting is the first paint; both ways in work by mouse and keyboard;
a returning visitor skips the intro.

**Acceptance Scenarios**:
1. **Given** a first visit, **When** the page loads, **Then** the greeting shows at once and the next lines rise in.
2. **Given** reduced motion, **When** the page loads, **Then** every line shows without animation.
3. **Given** the intro, **When** the doctor picks *Browse specialties*, **Then** the list of specialties opens.

### User Story 2 — Explore the body and zoom into a region (Priority: P1)

The doctor moves over an elegant, layered body; a region lights up with a label card (specialties, status,
"N workflows" for available ones); a click zooms into the region and lists its specialties.

**Independent Test**: hover the heart → *Cardiology · Not yet*; click the mouth → zoom → Dentistry and its
sub-specialties; the same through the region buttons by keyboard.

**Acceptance Scenarios**:
1. **Given** the explorer, **When** the pointer rests on a region, **Then** a label card shows its specialties with their status.
2. **Given** an available specialty, **When** its card shows, **Then** "N workflows" equals its included coverage lines.
3. **Given** a region, **When** it is chosen, **Then** the view zooms into it within 600 ms and lists its specialties.
4. **Given** keyboard only, **When** the doctor tabs to a region button and presses Enter, **Then** the same happens.

### User Story 3 — See my workspace assemble (Priority: P1)

Choosing Dentistry (or a dental sub-specialty) turns the zoomed mouth into a dental arch; the workspace cards
assemble around it from what the system really includes; the doctor can skip; it ends on "This is your clinic".

**Independent Test**: choose Dentistry → the arch → cards equal the specialty's included coverage → *Skip* jumps to the end.

**Acceptance Scenarios**:
1. **Given** an available specialty, **When** it is chosen, **Then** the scene assembles in at most 2.5 s.
2. **Given** the scene, **When** the doctor presses *Skip*, **Then** the final state shows at once.
3. **Given** a partial specialty, **When** the scene ends, **Then** what is not yet included is listed honestly.

### User Story 4 — Walk through real screens (Priority: P2)

*Explore your workflow* opens a 7-step tour on real screenshots of the product in the visitor's language and theme.

**Independent Test**: open the tour in Arabic and English — each step shows the matching screenshot; a missing
image falls back to the drawn screen.

**Acceptance Scenarios**:
1. **Given** the tour, **When** a step shows, **Then** its screenshot matches the page language and has fixed dimensions.
2. **Given** no screenshot for a step, **When** it shows, **Then** the drawn screen appears instead.

### User Story 5 — Ask for my specialty when it is not built yet (Priority: P2)

Choosing a not-yet specialty (e.g. Cardiology) shows "We're not there yet. But we want to be." with *Request my
specialty* / *Design partner*, and "N doctors asked" when the count is public; the request becomes a lead in the
console's Demand.

**Independent Test**: choose Cardiology → request → the lead and specialty request appear in the console.

### User Story 6 — Always current (Priority: P2)

Registry changes in the console (a status, a coverage line, a new specialty) reach the site within a minute without
a rebuild; with the API unreachable the site uses its build snapshot silently.

**Independent Test**: change Cardiology to *planned* in the console → reload the site → its screen offers *Design partner*.

### User Story 7 — Measure the journey (Priority: P3)

The console funnel counts the new steps (region zoomed, workspace scene completed or skipped, tour screenshots
viewed); hover is never tracked.

## Edge Cases
- API down: snapshot data, no visible error; a live-only new specialty simply does not appear.
- Region without specialties: its card says "No specialty here yet — tell us what you practice" with the request link.
- Narrow screens: the figure sits above the region buttons; no parallax; tap selects.
- Very slow devices: scenes are skippable; the explorer works without animation.
- A coverage line is removed in the console: the scene and the card counts change on the next live read.
- Screenshots of another language/theme missing: fall back to the other theme, then to the drawn screen.

## Requirements *(mandatory)*

### Functional Requirements
- **FR-001**: The greeting MUST be the first paint (text), with the follow-up lines animated only without reduced motion.
- **FR-002**: The journey MUST offer explore-by-body and browse-specialties as equal ways in, and a skip.
- **FR-003**: The body MUST be a layered drawing with a region for every registry region that has a place on it; regions without one appear as buttons (*Skin*, *Whole person*).
- **FR-004**: Hover or focus on a region MUST show a label card with its specialties and statuses; "N workflows" MUST equal the count of included coverage lines and show only for available or partial specialties.
- **FR-005**: Choosing a region MUST zoom into it within 600 ms (instant with reduced motion) and list its specialties; every pointer action MUST have a keyboard equivalent.
- **FR-006**: Choosing an available or partial dental specialty MUST show the dental-arch scene; its cards MUST come only from included coverage lines; it MUST finish within 2.5 s and be skippable.
- **FR-007**: Other available specialties MUST get a generic region scene built the same way.
- **FR-008**: The tour MUST show real screenshots per language and theme with fixed dimensions, falling back to drawn screens.
- **FR-009**: Screenshots MUST be produced by a repeatable capture from the fictional demo clinic and checked against a size budget; the demo clinic MUST offer a *showcase* story rich enough for every tour step (a full periodontal exam, an accepted phased treatment plan, an invoice with an insurer share, an open visit with intake).
- **FR-010**: The not-yet screen MUST keep 031's honest copy and request flows; "N doctors asked" MUST show only when the registry publishes a count.
- **FR-011**: The site MUST read the registry live with a short timeout and fall back to the build snapshot; static pages keep the snapshot.
- **FR-012**: Registry and public plan writes MUST clear the public catalogue cache; the public reads MUST carry a short browser cache lifetime.
- **FR-013**: The registry seed MUST add about twelve not-yet specialties and their regions with drawing anchors, and coverage (keyed) for the available and partial dental specialties; it MUST stay insert-only for rows and fill an anchor only where none is set and coverage only where it is empty, never changing operator edits.
- **FR-014**: The new journey events (region zoomed out, workspace card opened, workspace build skipped, journey back) MUST be allow-listed and counted in the funnel (new steps *explored* and *proof completed*); hover MUST NOT be tracked.
- **FR-015**: The journey scenes MUST use the dark stage tokens; content sections stay light; no raw colours.
- **FR-016**: Every new string MUST exist in English and Arabic; the figure is not mirrored in Arabic.
- **FR-017**: The console MUST link each specialty to its place on the site.
- **FR-018**: The claims check MUST pass; the journey MUST not name modules the registry does not include.
- **FR-019**: A coverage line MAY carry a key from a fixed list (appointments, patients, visits, intake, dental chart, periodontal chart, treatment plans, documents, billing, insurance, messaging, follow-ups, reports), each tied to a product module; an included line whose key needs a specialty module MUST belong to a specialty that has that module; the console MUST let an operator set the key and a region's drawing anchor.
- **FR-020**: The new scenes MUST load only after the visitor starts exploring; the home page's JavaScript MUST stay within budget, checked by the build.

### Key Entities
- **Body region** (existing): `anchor_key` now set by the seed for the drawing.
- **Specialty** (existing): `coverage` included lines drive cards and counts.
- **Screen manifest** (site file): tour set → step → files per language, theme and size with dimensions.
- **Site event** (existing): new allowed names.

## Success Criteria *(mandatory)*
- **SC-001**: Lighthouse mobile performance ≥ 94 and accessibility 100 on `/` and `/en/`; LCP is the greeting text and does not regress (≤ 2.7 s); CLS < 0.1.
- **SC-002**: Home page JavaScript ≤ 90 KB gzip (the build fails otherwise); each scene chunk ≤ 35 KB gzip, loaded only after *Explore*.
- **SC-003**: A console registry change appears on the site within 60 seconds without a rebuild.
- **SC-004**: Every region of the seeded registry is reachable by pointer and by keyboard; screen readers announce the label card.
- **SC-005**: Workspace cards and "N workflows" always equal the specialty's included coverage (tested).
- **SC-006**: The tour shows real screenshots for all 7 steps in Arabic and English, light and dark; total images ≤ 6 MB, each ≤ 150 KB.

## Assumptions
- 2.5D means layered SVG with depth cues; no WebGL, no external model.
- The demo clinic's data are fictional, so screenshots contain no real personal data.
- The not-yet specialties are *requested* status; their pages are not built (031's `published()` rule), the journey shows their status screen.
