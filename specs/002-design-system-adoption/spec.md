# Feature Specification: Design System Adoption

**Feature Branch**: `002-design-system-adoption`

**Created**: 2026-09-21

**Status**: Draft

**Input**: User description: "Design system adoption: rebuild the client's visual layer on the element vocabulary of the reference front-end (ClinicHub-Front — its `design-system.css` tokens and `site.css` shell/page patterns) with the project's own palette and the Cairo typeface — implements MVP Spec §3 Frontend Structure, Appendix A naming, and docs/rules.md §3 Design System; covers phases.md Phase 1 "Design system components" ⚠ and "UI layout & routing skeleton" polish, and lays the UI foundation every later module builds on. Scope: (1) design tokens mirroring the reference token set but with the project's blue as primary and neutral cool grays instead of emerald/brass, keeping the reference's status colours; (2) Cairo self-hosted (400/500/600/700) as the single typeface; (3) rebuild Button/Input/Select/Alert and add Badge, IconWrapper, Card, StatCard, PageHeader, TableCard, FilterBar, Textarea, Toggle, FormField hint/error, Modal, Pagination, Avatar, Timeline, DetailCard, Toast, EmptyState, skeleton; (4) the app shell (264px sidebar + 64px header + content body) and the auth 'ticket' card, RTL/LTR; (5) restyle the seven existing screens without changing behaviour; (6) keep the design-system guard test and add a gallery that renders every primitive in en and ar. Not in scope: new business features, Bootstrap, importing the reference CSS wholesale, dark mode."

> The reference application (`ClinicHub-Front/`, kept locally and git-ignored) is a *visual*
> reference only. This feature adopts its **element vocabulary and proportions**; it does not import
> its stylesheets, framework or markup.

**Implements**: MVP Spec §3 Frontend Structure (`components/` shared UI, `layouts/`, `styles/` global styles & design tokens), Appendix A naming; `docs/rules.md` §3 Design System.

**Covers `phases.md`**: Phase 1 "Design system components" ⚠ (Modal/Table/Badge/Card primitives not yet built), "UI layout & routing skeleton" (visual completion). Provides the UI foundation required by Phases 2–5 (appointments calendar, encounter forms, billing tables, dashboard).

## Clarifications

### Session 2026-09-21

- Q: The reference uses an emerald primary and a brass accent — what palette should the project use? → A: Keep the project's current blue as the primary family; neutral cool grays for surfaces/text; keep the reference's status colours (success/warning/info/danger); the brass "accessory" slot becomes a single neutral accent.
- Q: How far should the first pass go? → A: Tokens + primitives + application shell + restyle of the seven existing screens. Not the reference's other page compositions (they belong to later modules).
- Q: Typeface? → A: Cairo (provided in `Fonts/`), self-hosted, replacing the reference's IBM Plex family for display, body and numeric text.

## User Scenarios & Testing *(mandatory)*

The users are the **clinic staff** who use the existing screens every day in Arabic or English, the
**clinic owner** who judges the product by how professional it looks, and the **development team**
who must build twelve more modules on a consistent kit.

### User Story 1 - One coherent visual language (Priority: P1)

A receptionist opens the application and every screen — sign-in, dashboard, patients, admin — uses
the same typeface (Cairo), the same spacing rhythm, the same corner radii, shadows, colours and
control shapes as the reference design, in the project's blue rather than the reference's green.
Switching to Arabic mirrors the layout completely (sidebar on the right, icons and inset markers
flipped) with no misaligned or clipped element.

**Why this priority**: A design system that is not applied everywhere is not a design system. This
story delivers the tokens and the shell that every other story and every later module inherits.

**Independent Test**: Open each of the seven screens in English and in Arabic and compare against
the reference proportions (sidebar 264 px, header 64 px, content padding, radii, type scale); no
screen shows the previous look, a second typeface, or a left-to-right artefact in Arabic.

**Acceptance Scenarios**:

1. **Given** the application in English, **When** any screen is displayed, **Then** all text renders
   in Cairo (weights 400–700 only), headings use the display scale (32/24/18 px), body text 14 px on a
   22 px line, and no element uses the previous blue-on-grey Tailwind look.
2. **Given** the application in Arabic, **When** the shell is displayed, **Then** the sidebar sits on
   the right, the active-item marker is on the sidebar's inner edge, chevrons/icons that indicate
   direction are mirrored, and numbers/identifiers remain left-to-right.
3. **Given** a keyboard user, **When** they tab through any screen, **Then** every focusable control
   shows the same visible focus ring in the accent colour.
4. **Given** the palette, **When** primary buttons, active navigation, links and focus rings are
   inspected, **Then** they use the project blue family — never the reference's emerald or brass.

---

### User Story 2 - The application shell (Priority: P1)

Signed-in staff work inside a fixed shell: a 264 px sidebar (logo, grouped navigation sections with
an inset-bar active state, a profile block showing name and role), a 64 px top header (language
toggle, user block) and a scrollable content area whose width is capped for readability.

**Why this priority**: The shell frames every screen of every future module; it must be right before
pages are built on it.

**Independent Test**: Sign in, resize the window from 1920 px to 1024 px, switch language, navigate
between all routes; the shell stays fixed, the content scrolls independently, the active item follows
the route, and the profile block shows the signed-in user.

**Acceptance Scenarios**:

1. **Given** a signed-in user, **When** the shell renders, **Then** the sidebar shows the product
   name, navigation grouped under section labels, the current route highlighted with an inset bar
   and tinted background, and the profile block with the user's name and role.
2. **Given** content longer than the viewport, **When** the user scrolls, **Then** only the content
   area scrolls; sidebar and header stay in place.
3. **Given** a 1920 px wide window, **When** a page renders, **Then** its content is centred with a
   maximum width so lines do not stretch across the whole screen.
4. **Given** the language toggle in the header, **When** clicked, **Then** the whole shell flips
   direction and re-labels within the same frame, with no page reload.

---

### User Story 3 - Complete primitive kit with a gallery (Priority: P1)

A developer building any later screen finds every reference element as a ready component: badges
and status chips, icon wrappers, cards, stat cards, page header with actions, table card (header bar,
table, avatar cell, empty state, actions column), filter bar, text field, select with custom chevron,
textarea, toggle, field hint/error, modal, pagination, avatar with initials, timeline, detail
card/row, toast, empty state and loading skeleton. A gallery screen (developer-only) renders every
component in every variant in both languages for visual review.

**Why this priority**: It removes the temptation to hand-build controls (which the constitution
forbids) and makes reviews of later features about behaviour, not styling.

**Independent Test**: Open the gallery route in English and Arabic; every component listed above
appears in every documented variant, and an automated check confirms each component is rendered
there. The design-system guard still fails on any raw form control or button outside the kit.

**Acceptance Scenarios**:

1. **Given** the gallery, **When** opened, **Then** every primitive listed above renders with all its
   variants, with labels naming the variant.
2. **Given** the gallery in Arabic, **When** inspected, **Then** every component mirrors correctly
   (chevrons, inset markers, pagination order, modal close-button position).
3. **Given** a modal is open, **When** the user presses Escape or clicks the backdrop, **Then** it
   closes and focus returns to the element that opened it; while open, Tab cycles only inside it.
4. **Given** a toast is triggered, **When** it appears, **Then** it stacks in the corner appropriate
   to the reading direction and dismisses itself after 4 seconds (default) or on click.
5. **Given** a page that adds a raw text field or button, **When** the automated checks run,
   **Then** the design-system guard fails naming the file.

---

### User Story 4 - Existing screens restyled, behaviour unchanged (Priority: P2)

The seven current screens are rebuilt on the kit: Login on the "ticket" auth card; Dashboard as a
stats grid of stat cards; Patients list as a table card with a filter bar; Add patient on the form
system with inline field errors; Patient profile as detail cards plus a timeline; Admin users as a
table card whose "add user" form opens in a modal; Admin organisation as a form card. Everything the
screens do today keeps working exactly the same.

**Why this priority**: Staff see the new design on the screens they already use, and the existing
regression tests prove nothing broke.

**Independent Test**: Run the existing page tests unchanged (they assert behaviour, not styling) and
walk the seven screens in both languages; every flow from feature 001's quickstart §8 still passes.

**Acceptance Scenarios**:

1. **Given** the sign-in screen, **When** displayed, **Then** it uses the auth card with the
   perforated top edge, centred logo/title, and the full-width primary button; sign-in, banner and
   inline errors behave as before.
2. **Given** the patients list, **When** displayed, **Then** it is a table card with a header bar,
   the search in a filter bar, avatar-initial cells, a consistent actions column and the empty state;
   search and navigation behave as before.
3. **Given** the admin users screen, **When** "Add user" is clicked, **Then** the form opens in a
   modal; submitting with errors shows inline field messages and a banner inside the modal; success
   closes the modal and refreshes the table.
4. **Given** the patient profile, **When** displayed, **Then** demographics appear in a detail card
   with field rows and the appointments appear as a timeline with coloured markers.
5. **Given** all seven screens, **When** the automated page checks run, **Then** they pass without
   modification of their behavioural assertions.

---

### User Story 5 - Self-hosted typeface and performance (Priority: P3)

Cairo loads from the application itself (no third-party font service), in only the four weights the
kit uses, without blocking the first paint; text is readable immediately with a system fallback and
swaps to Cairo when ready.

**Why this priority**: Clinics may run on restricted networks; the reference depended on an external
font service.

**Independent Test**: Load the application with external network blocked; the UI renders and, once
the local font files are served, displays in Cairo. Only four font files are requested.

**Acceptance Scenarios**:

1. **Given** a first visit, **When** the page loads, **Then** text is visible before the font
   finishes loading and then re-renders in Cairo without layout jumps in the shell.
2. **Given** the network panel, **When** a page loads, **Then** exactly four font files (400, 500,
   600, 700) are requested, all from the application's own origin.

---

### Edge Cases

- **Long Arabic labels** in the sidebar and table headers wrap or truncate with an ellipsis rather
  than overflowing the 264 px sidebar or breaking table layout.
- **Very long names/e-mails** in table cells and profile blocks truncate with a tooltip-style title,
  never push the actions column off-screen.
- **Mixed-direction content** (an English e-mail inside an Arabic row, a phone number) keeps its own
  direction and alignment.
- **Narrow viewports** (1024 px): the content grid drops from four stat cards per row to two; tables
  scroll horizontally inside their card instead of squashing columns.
- **Reduced-motion preference**: transitions and the ticket "print" animation are disabled.
- **Font unavailable** (blocked or failed): the system fallback stack is used with no broken layout.
- **Modal over modal** is not supported; opening a second modal replaces the first.
- **Toasts** accumulate at most a handful; older ones are dismissed first.
- **Existing tests reference control labels and roles, not classes**; restyling must not rename
  labels or change accessible roles.

## Requirements *(mandatory)*

### Functional Requirements

**Tokens & typography**

- **FR-001**: The application MUST define a single set of design tokens (colour, typography scale,
  spacing scale, radii, shadows, motion) that every component and screen consumes; no component MAY
  hard-code a colour, radius or shadow value outside the token set.
- **FR-002**: The colour tokens MUST mirror the reference's *roles* (background, surface, subtle
  surface, border, text/secondary/faint, table header, sidebar hover, primary with hover/strong/light/
  soft/deep variants, one neutral accent, success/warning/info/danger each with base/background/text)
  with the project blue as the primary family and neutral cool greys; status colours MUST keep the
  reference values.
- **FR-003**: The typography tokens MUST define the reference scale (h1 32/42, h2 24/32, h3 18/26,
  lg 16/26, md 14/22, sm 13) and weights 400/500/600/700, using Cairo for display, body and numeric
  text with tabular numerals for numbers and identifiers.
- **FR-004**: Cairo MUST be served from the application's own origin in exactly four weight files
  with a non-blocking loading strategy and a system fallback stack.
- **FR-005**: Spacing MUST follow the reference scale (5, 10, 12, 15, 20, 24, 30, 40, 48, 56 px);
  radii 10/14/18/24 px plus pill and circle; shadows xs/sm/md/lg/xl plus a primary-tinted shadow.

**Primitive kit**

- **FR-006**: The kit MUST provide, as shared components: Button (primary, secondary, danger, ghost,
  icon-only, small, loading), Input, Select (custom chevron), Textarea, Toggle, FormField hint and
  error, Badge (success, warning, info, danger, primary, secondary, neutral, large), IconWrapper
  (primary, blue, amber, green, neutral), Card, StatCard, PageHeader (title, optional icon, actions),
  TableCard (header bar, table, avatar cell, empty state, actions column), FilterBar, Modal (header,
  body, footer), Pagination, Avatar (image or initials), Timeline (items with success/info/warning/
  danger markers), DetailCard with DetailRow, Toast, EmptyState, Skeleton.
- **FR-007**: Every component MUST be fully usable in both reading directions with no per-direction
  props: directional spacing, borders, markers and icons MUST flip automatically.
- **FR-008**: Modal MUST trap keyboard focus while open, close on Escape and on backdrop click,
  restore focus to the opener on close, and prevent the page behind it from scrolling.
- **FR-009**: Toasts MUST stack in the reading-direction-appropriate corner, auto-dismiss after a
  configurable time (default 4 seconds), dismiss on click, and be announced to assistive
  technology.
- **FR-010**: Every component MUST expose a visible focus state using the accent ring token and
  MUST keep the accessible roles/labels the existing tests rely on (buttons, text boxes, comboboxes,
  alerts, headings).
- **FR-011**: A developer-only gallery screen MUST render every component in every variant in both
  languages; an automated check MUST fail if a kit component is missing from the gallery.
- **FR-012**: The existing automated guard against raw form controls and buttons outside the kit
  MUST remain in force and MUST be extended to the new shell and gallery files.

**Application shell**

- **FR-013**: The shell MUST consist of a fixed 264 px sidebar (product name, navigation grouped
  under section labels, active item with tinted background and inset bar, profile block with name and
  role), a fixed 64 px header (language toggle, user block) and an independently scrolling content
  area with a maximum width of 1560 px, all mirrored in Arabic.
- **FR-014**: The sign-in screen MUST use the auth card layout (perforated top edge, centred logo
  and title, full-width primary button) on a subtly tinted background.

**Existing screens**

- **FR-015**: The seven existing screens (Login, Dashboard, Patients list, Add patient, Patient
  profile, Admin users, Admin organisation) MUST be rebuilt on the kit as described in User Story 4,
  and their existing behavioural tests MUST pass without changing their assertions.
- **FR-016**: The "add user" form on the admin users screen MUST open in a modal; validation errors
  MUST appear inline and as a banner inside the modal.
- **FR-017**: Every new user-visible string MUST exist in both catalogues; the parity check MUST
  keep passing.
- **FR-018**: Motion MUST respect the user's reduced-motion preference.

### Success Criteria *(mandatory)*

- **SC-001**: 100% of the seven screens render in Cairo with the new tokens in both languages; a
  visual walk-through finds 0 elements in the previous style and 0 mirrored-layout defects in Arabic.
- **SC-002**: The gallery shows 100% of the kit's components and variants; the automated
  gallery-coverage check and the design-system guard both pass.
- **SC-003**: 0 hard-coded colour, radius or shadow values outside the token definitions in kit and
  page code (automated scan).
- **SC-004**: All existing behavioural page tests pass unchanged (0 assertion edits), plus new
  tests for Modal focus/escape/backdrop, Toast stacking/dismissal, Pagination and Toggle.
- **SC-005**: First paint is not blocked by fonts; exactly 4 font files are loaded from the
  application origin; the application renders correctly with fonts blocked.
- **SC-006**: Keyboard traversal of every screen shows a visible focus ring on 100% of interactive
  elements.
- **SC-007**: Reviewers comparing side by side with the reference confirm matching proportions for
  sidebar width, header height, radii, type scale and control heights (±2 px).

## Assumptions

- **Palette**: primary = the project's current blue (the "blue-600" family) with derived hover /
  strong / light / soft / deep variants; neutral accent replaces brass; status colours copied from
  the reference; greys are neutral (cool) rather than green-tinted. A small palette table is fixed in
  the plan and can be re-tokened later without touching components.
- **Typeface**: Cairo from the local `Fonts/` folder; only Regular/Medium/SemiBold/Bold are shipped
  (Light/ExtraLight/ExtraBold/Black are not used by the kit).
- **Reference is vocabulary, not code**: the reference's stylesheets, Bootstrap dependency and Razor
  markup are not imported; components are rebuilt natively in the project's UI stack.
- **Behaviour freeze**: no endpoint, data shape or user flow changes; feature 001's tests remain the
  behavioural contract.
- **Gallery is developer-only**: reachable under an obvious route (e.g. `/dev/gallery`) behind
  authentication, not linked from navigation.
- **Icons**: the existing icon library stays; the reference's icon font is not adopted.
- **Dark mode, theming per organisation, mobile navigation drawer** are out of scope (post-MVP;
  tokens are structured so they can be added later).
- **Out of scope**: any new business feature; changes to server code; reproducing the reference's
  other page compositions (appointments, billing, etc. — they arrive with their modules).
